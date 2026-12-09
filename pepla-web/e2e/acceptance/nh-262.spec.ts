import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { ON_DEV, test as base, expect } from './support/fixtures';
import { GuestFake, Watch, type GuestAnswer, type Rating } from './support/rec-ui-03/guest-fake';

/**
 * NH-262 (REC-UI-03.1) · The guest scoring page's Decision choices are one radio group in two columns. Green, standard lane.
 * Lock acceptance-lock/nh-262 (with nh-264, nh-265 and the 14 design system pins). Spec:
 * /mnt/project-files/onboarding-cards/specs/NH-262-264-265.md, AC-262-1 to AC-262-6. Notes: cards/nh-262.md.
 *
 * The page against REC-UI-03's fake scoring API (support/rec-ui-03/guest-fake.ts, used as it is), at 1280 and 390 wide.
 * The locked rec-ui-03 AC-6 and AC-13 tests stay as they are and keep judging the submit body and the kit structure; this file adds
 * the one-group, keyboard and two-column checks. No pepla-dev test (look and keyboard only). Nothing calls Bedrock or any paid AI.
 *
 * Pinned by the test writer where the spec leaves a choice (each is in cards/nh-262.md):
 *  - D-T-262.1 "The options list" is the one `.pp-field__options` element that holds all four tiles; it sits inside the Decision
 *              fieldset with no `pp-grid` and no second options list between them (spec step 3.2: no extra wrapper, no nested list).
 *  - D-T-262.2 The keyboard walk starts on the last criterion's slider and presses Tab once to reach the group (nothing is chosen at the
 *              start, so the browser puts focus on the first choice, Strong no); arrows then choose as they move.
 *  - D-T-262.3 A `role="radiogroup"` inside the fieldset is allowed only on an element that holds all four radios.
 */

// ---------------------------------------------------------------- words (kit, as REC-UI-03 locked them)

const DECISION = 'Decision';
const SUBMIT = 'Submit feedback';
// child lock nh-262.1 (NH-360): Iggie's guest line, 9 Dec 2026. A guest's feedback is saved without a name.
const DONE = 'Thank you. Your feedback is saved with the time.';
const DECISIONS: Array<{ label: string; help: string; code: Rating }> = [
  { label: 'Strong no', help: 'Do not hire, and say why', code: 'STRONG_NO' },
  { label: 'No', help: 'Not this time', code: 'NO' },
  { label: 'Yes', help: 'Hire', code: 'YES' },
  { label: 'Strong yes', help: 'Hire, and move fast', code: 'STRONG_YES' },
];
const CRITERIA = [
  { key: 'forklift_safety', label: 'Forklift safety' },
  { key: 'route_planning', label: 'Route planning' },
  { key: 'communication', label: 'Communication' },
];
const ANSWER: GuestAnswer = {
  candidate_first: 'Bongani',
  candidate_last: 'Mthembu',
  role_title: 'Fleet controller',
  interview_type: 'TECHNICAL',
  interview_at: '2026-11-03T08:00:00.000Z',
  criteria: CRITERIA,
  expires_at: '2026-11-10T08:00:00.000Z',
};
const tok = (tag: string) => `${tag}${'x'.repeat(Math.max(0, 32 - tag.length))}`.replace(/[^A-Za-z0-9_-]/g, '_');

// ---------------------------------------------------------------- fixtures and helpers

type Fixtures = { guest: GuestFake | null; watch: Watch };
const test = base.extend<Fixtures>({
  guest: async ({ context, baseURL }, use) => {
    if (ON_DEV) return use(null);
    const fake = new GuestFake(new URL(baseURL!).origin);
    await fake.install(context);
    await use(fake);
    expect(fake.contractErrors, 'every answer the fake gave matches api/openapi.yaml').toEqual([]);
  },
  watch: [async ({ page }, use) => {
    const w = new Watch();
    w.track(page);
    await use(w);
    expect(w.pageErrors, 'no uncaught error in the page').toEqual([]);
  }, { auto: true }],
});

const phone = () => test.info().project.name === 'phone-390';
const radios = (page: Page) => page.getByRole('radio');
const submit = (page: Page) => page.getByRole('button', { name: SUBMIT, exact: true });

async function openForm(page: Page, guest: GuestFake, token: string): Promise<void> {
  guest.add(token, ANSWER);
  await page.goto('about:blank');
  await page.goto(`/score#token=${encodeURIComponent(token)}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Interview feedback for Bongani Mthembu');
  await expect(page.getByRole('slider')).toHaveCount(CRITERIA.length);
  await page.evaluate(() => document.fonts.ready);
}

/** Which Decision is chosen now (labels, in page order), and which element has focus. */
async function state(page: Page): Promise<{ checked: string[]; focused: string }> {
  return page.evaluate(() => {
    const label = (el: Element | null) => {
      const input = el as HTMLInputElement | null;
      if (!input || input.type !== 'radio') return el ? `${el.tagName.toLowerCase()}${(el as HTMLElement).getAttribute('aria-label') ? ` ${(el as HTMLElement).getAttribute('aria-label')}` : ''}${input?.labels?.[0] ? ` ${input.labels[0].textContent?.trim()}` : ''}` : 'nothing';
      const help = (input.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim();
      return `radio ${(input.labels?.[0]?.textContent ?? '').replace(help, '').replace(/\s+/g, ' ').trim()}`;
    };
    const all = [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    return { checked: all.filter((r) => r.checked).map((r) => label(r).replace(/^radio /, '')), focused: label(document.activeElement) };
  });
}

/** The tiles' boxes and the options list's, with how they nest in the Decision fieldset. */
async function layout(page: Page) {
  return page.evaluate(() => {
    const inputs = [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    const tiles = inputs.map((i) => i.closest('.pp-radio') as HTMLElement | null);
    const lists = [...new Set(tiles.map((t) => t?.closest('.pp-field__options') ?? null))];
    const list = lists.length === 1 ? lists[0] as HTMLElement | null : null;
    const fieldsets = [...new Set(inputs.map((i) => i.closest('fieldset')))];
    const between: string[] = [];
    for (let el = list?.parentElement ?? null; el && el !== fieldsets[0]; el = el.parentElement) between.push(...[...el.classList].filter((c) => /^pp-(grid|field__options)/.test(c)));
    const box = (e: Element | null) => { const r = e?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null; };
    return {
      tiles: tiles.map(box), list: box(list), listsHoldingTiles: lists.length,
      listClasses: list ? [...list.classList] : [], between,
      page: { scroll: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), width: document.documentElement.clientWidth },
    };
  });
}

// ================================================================ AC-262-1 and AC-262-2 One group, by keyboard

test.describe('NH-262 One radio group', () => {
  test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake scoring API.'));

  test('AC-262-1 The Decision choices are one radio group: four radios with one shared name, in one fieldset whose legend is "Decision"', async ({ page, guest }) => {
    await openForm(page, guest!, tok('nh262one'));
    await expect(radios(page)).toHaveCount(4);
    const g = await radios(page).evaluateAll((els) => {
      const inputs = els as HTMLInputElement[];
      const sets = [...new Set(inputs.map((i) => i.closest('fieldset')))];
      return {
        names: [...new Set(inputs.map((i) => i.name))],
        fieldsets: sets.length,
        legend: sets[0]?.querySelector(':scope > legend')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
        legends: sets[0] ? sets[0].querySelectorAll('legend').length : 0,
        radiosInFieldset: sets[0] ? sets[0].querySelectorAll('input[type="radio"]').length : 0,
      };
    });
    expect(g.names.length, `one name shared by all four (names: ${JSON.stringify(g.names)})`).toBe(1);
    expect(g.names[0], 'the shared name is not empty').toBeTruthy();
    expect(g.fieldsets, 'all four in one fieldset').toBe(1);
    expect(g.legend, 'the fieldset\'s legend').toBe(DECISION);
    expect(g.legends, 'one legend in the fieldset (no legend per tile)').toBe(1);
    expect(g.radiosInFieldset, 'the fieldset holds the four Decisions and no other radio').toBe(4);
    const group = page.getByRole('group', { name: DECISION, exact: true });
    await expect(group, 'the fieldset is a group named "Decision"').toHaveCount(1);
    await expect(group.getByRole('radio')).toHaveCount(4);
  });

  test('AC-262-2 Keyboard: Tab reaches the group once, the arrow keys move the choice through Strong no, No, Yes, Strong yes and wrap, Tab then leaves to Notes; each radio is named by its label; no radiogroup per tile', async ({ page, guest }) => {
    await openForm(page, guest!, tok('nh262keys'));
    // Each radio's accessible name starts with its own label; one name for all four.
    for (const d of DECISIONS) await expect(page.getByRole('radio', { name: new RegExp(`^${d.label}\\b`) }), `"${d.label}" names one radio`).toHaveCount(1);
    for (const [i, d] of DECISIONS.entries()) await expect(radios(page).nth(i), `radio ${i + 1} is ${d.label}`).toHaveAccessibleName(new RegExp(`^${d.label}(\\s|$)`));
    const roles = await page.evaluate(() => [...(document.querySelector('input[type="radio"]')?.closest('fieldset')?.querySelectorAll('[role="radiogroup"]') ?? [])]
      .map((g) => g.querySelectorAll('input[type="radio"]').length));
    expect(roles.filter((n) => n !== 4), 'no role="radiogroup" on a tile or a tile wrapper (only on an element holding all four, if at all)').toEqual([]);

    // Tab from the last slider: one stop in the group.
    await page.getByRole('slider', { name: CRITERIA[2]!.label, exact: true }).focus();
    await page.keyboard.press('Tab');
    expect((await state(page)).focused, 'Tab from the last slider lands on the first Decision').toBe('radio Strong no');
    const walk: Array<[string, string]> = [
      ['ArrowRight', 'No'], ['ArrowDown', 'Yes'], ['ArrowRight', 'Strong yes'], ['ArrowDown', 'Strong no'],
      ['ArrowLeft', 'Strong yes'], ['ArrowUp', 'Yes'], ['ArrowLeft', 'No'],
    ];
    for (const [key, want] of walk) {
      await page.keyboard.press(key);
      const s = await state(page);
      expect(s.checked, `${key}: the choice moves to ${want}`).toEqual([want]);
      expect(s.focused, `${key}: focus moves with it`).toBe(`radio ${want}`);
    }
    await page.keyboard.press('Tab');
    await expect(page.getByRole('textbox', { name: /^Notes/ }), 'the next Tab leaves the group for Notes').toBeFocused();
    await page.keyboard.press('Shift+Tab');
    expect((await state(page)).focused, 'Shift+Tab comes back to the chosen Decision, once').toBe('radio No');
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByRole('slider', { name: CRITERIA[2]!.label, exact: true }), 'and the next Shift+Tab leaves the group').toBeFocused();
  });
});

// ================================================================ AC-262-3 and AC-262-4 Two columns, one on a phone

test.describe('NH-262 Columns', () => {
  test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake scoring API.'));

  test('AC-262-3 At 1280: one options list, two columns and two rows; the two tiles of each row have the same height and width (within 1 px)', async ({ page, guest }) => {
    test.skip(phone(), 'Desktop only: AC-262-4 is the phone.');
    await openForm(page, guest!, tok('nh262wide'));
    const l = await layout(page);
    expect(l.listsHoldingTiles, `one options list holds all four tiles (D-T-262.1; ${JSON.stringify(l.tiles)})`).toBe(1);
    expect(l.between, 'no pp-grid and no second options list between the fieldset and the options list').toEqual([]);
    const [a, b, c, d] = l.tiles as Array<{ x: number; y: number; w: number; h: number }>;
    const at = JSON.stringify(l.tiles);
    expect(Math.abs(a.y - b.y), `Strong no and No on one row (${at})`).toBeLessThanOrEqual(1);
    expect(Math.abs(c.y - d.y), `Yes and Strong yes on one row (${at})`).toBeLessThanOrEqual(1);
    expect(c.y, `Yes starts a second row, under the first (${at})`).toBeGreaterThanOrEqual(a.y + a.h - 1);
    expect(Math.abs(a.x - c.x), `Strong no and Yes in the first column (${at})`).toBeLessThanOrEqual(1);
    expect(Math.abs(b.x - d.x), `No and Strong yes in the second column (${at})`).toBeLessThanOrEqual(1);
    expect(b.x, `the second column is right of the first (${at})`).toBeGreaterThanOrEqual(a.x + a.w - 1);
    expect(Math.abs(a.h - b.h), `row 1 heights equal (${at})`).toBeLessThanOrEqual(1);
    expect(Math.abs(c.h - d.h), `row 2 heights equal (${at})`).toBeLessThanOrEqual(1);
    expect(Math.abs(a.w - b.w), `row 1 widths equal (${at})`).toBeLessThanOrEqual(1);
    expect(Math.abs(c.w - d.w), `row 2 widths equal (${at})`).toBeLessThanOrEqual(1);
    // The two columns fill the options list between them.
    expect(a.x - l.list!.x, 'the first column starts at the options list\'s left edge').toBeLessThanOrEqual(1);
    expect(Math.abs(b.x + b.w - (l.list!.x + l.list!.w)), 'the second column ends at its right edge').toBeLessThanOrEqual(1);
  });

  test('AC-262-4 At 390: one column, four rows in the Decision order, each tile the full width of the options list (within 1 px), no sideways scroll', async ({ page, guest }) => {
    test.skip(!phone(), 'Phone only: AC-262-3 is the desktop.');
    await openForm(page, guest!, tok('nh262phone'));
    const l = await layout(page);
    expect(l.listsHoldingTiles, `one options list holds all four tiles (D-T-262.1; ${JSON.stringify(l.tiles)})`).toBe(1);
    expect(l.between, 'no pp-grid and no second options list between the fieldset and the options list').toEqual([]);
    const t = l.tiles as Array<{ x: number; y: number; w: number; h: number }>;
    for (const [i, x] of t.entries()) {
      expect(Math.abs(x.x - l.list!.x), `${DECISIONS[i]!.label}: starts at the options list's left edge`).toBeLessThanOrEqual(1);
      expect(Math.abs(x.w - l.list!.w), `${DECISIONS[i]!.label}: the full width of the options list (${x.w} of ${l.list!.w})`).toBeLessThanOrEqual(1);
      if (i) expect(x.y, `${DECISIONS[i]!.label}: on its own row, under ${DECISIONS[i - 1]!.label}`).toBeGreaterThanOrEqual(t[i - 1]!.y + t[i - 1]!.h - 1);
    }
    expect(l.page.scroll, 'no sideways scroll').toBeLessThanOrEqual(l.page.width);
  });
});

// ================================================================ AC-262-5 The same rating, once

test.describe('NH-262 Submit', () => {
  test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake scoring API.'));

  async function scoreAll(page: Page): Promise<void> {
    for (const c of CRITERIA) await page.getByRole('slider', { name: c.label, exact: true }).fill('3');
  }

  test('AC-262-5 A Decision chosen with the keyboard sends its own rating, once, on submit', async ({ page, guest }) => {
    const t = tok('nh262sendkeys');
    await openForm(page, guest!, t);
    await scoreAll(page);
    await page.getByRole('slider', { name: CRITERIA[2]!.label, exact: true }).focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    expect((await state(page)).checked, 'two arrows from Strong no choose Yes').toEqual(['Yes']);
    expect(guest!.posts(), 'nothing is sent before submit').toHaveLength(0);
    await submit(page).click();
    await expect(page.getByText(DONE, { exact: true })).toBeVisible();
    const posts = guest!.posts();
    expect(posts, 'one POST').toHaveLength(1);
    expect(posts[0]!.body, 'the same body as today: the scores, the rating, no comment').toEqual({ scores: { forklift_safety: 3, route_planning: 3, communication: 3 }, rating: 'YES' });
  });

  test('AC-262-5 Each Decision, picked by a tap or click on its tile, sends its own rating, once', async ({ page, guest }) => {
    for (const d of DECISIONS) {
      const t = tok(`nh262pick${d.code.replace(/_/g, '')}`);
      await openForm(page, guest!, t);
      await scoreAll(page);
      const id = await page.getByRole('radio', { name: new RegExp(`^${d.label}\\b`) }).getAttribute('id');
      const label = page.locator(`label[for="${id}"]`);
      if (phone()) await label.tap(); else await label.click();
      expect((await state(page)).checked, `${d.label} is the only choice`).toEqual([d.label]);
      await submit(page).click();
      await expect(page.getByText(DONE, { exact: true })).toBeVisible();
      const mine = guest!.posts().filter((x) => x.token === t);
      expect(mine, `${d.label}: one POST`).toHaveLength(1);
      expect(mine[0]!.body.rating, `${d.label}: its own code`).toBe(d.code);
    }
  });
});

// ================================================================ AC-262-6 Kit and axe

test.describe('NH-262 Kit and axe', () => {
  test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake scoring API.'));

  test('AC-262-6 The Decision is the kit\'s: one options list with the two-column class and four pp-radio--tile tiles; axe finds no serious or critical issue', async ({ page, guest }) => {
    await openForm(page, guest!, tok('nh262kit'));
    const l = await layout(page);
    expect(l.listsHoldingTiles, 'one options list').toBe(1);
    expect(l.listClasses, 'the options list draws two columns with the design system class (one column on a phone by the same class)').toEqual(expect.arrayContaining(['pp-field__options', 'pp-field__options--2']));
    await expect(page.locator('.pp-radio.pp-radio--tile')).toHaveCount(4);
    const help = await radios(page).evaluateAll((els) => els.map((el) => (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)?.textContent?.trim() ?? '').join(' ')));
    expect(help, 'each Decision keeps its helper line').toEqual(DECISIONS.map((d) => d.help));
    for (const state of ['nothing chosen', 'Strong yes chosen']) {
      if (state !== 'nothing chosen') await radios(page).nth(3).check({ force: true });
      const results = await new AxeBuilder({ page }).analyze();
      const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => `${v.impact}: ${v.id} (${v.nodes.length}) ${v.help} :: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
      expect(bad, `axe, ${state}`).toEqual([]);
    }
  });
});
