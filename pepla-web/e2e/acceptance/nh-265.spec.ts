import type { Locator, Page } from '@playwright/test';
import { FAKE, ON_DEV, test as base } from './support/fixtures';
import { WHO, enter, quiet } from './support/rec-ui/harness';
import { W } from './support/rec-ui-02/lists';
import { P, expect, rows, seedTiles, test as todayTest, type Tile } from './support/rec-ui-05/flags-fake';
import { RegistrationFake, threePartners } from './support/onb-03/registration-fake';

/**
 * NH-265 · Small button height on a phone, and the "Not hired" button on the Pipeline list. Green, standard lane.
 * Lock acceptance-lock/nh-262 (one lock for NH-262, NH-264, NH-265 and the 14 design system pins). Spec:
 * /mnt/project-files/onboarding-cards/specs/NH-262-264-265.md, AC-265-1 to AC-265-4 (decisions D-265.1 and D-265.2, Q-1 taken).
 * Notes: cards/nh-262.md.
 *
 * The design system rule (PR 74): up to 767 px wide a small text button is 48 px tall, as a small field; an icon-only or link-look
 * small button stays 32 px; from 768 px every small button is 32 px. Screens: Candidates and the Pipeline list (REC-UI-01's harness,
 * A's Recruiter), Today (REC-UI-05's flags fake, used as it is, its tiles list set), and the register employee confirmation step
 * (ONB-03's registration fake, used as it is). 1280 and 390 wide. No pepla-dev test. Nothing calls Bedrock or any paid AI.
 *
 * Pinned by the test writer where the spec leaves a choice (each is in cards/nh-262.md):
 *  - D-T-265.1 A control's height is the height the design system sets: its border box (getBoundingClientRect), less the top and
 *              bottom border where it sizes its content box (`drawn` below), never the invisible 44 px tap area (`::after`).
 *  - D-T-265.2 "Inside their row or card header" (AC-265-4): the button's box lies inside the row's (or the card header's) box, and
 *              overlaps neither the row's title, meta and lozenge nor the card's title.
 *  - D-T-265.3 Today with an offer: the seeded approval tile carries an offer (as the server sends it since NH-345), so the rows show
 *              both "Open offer" and "Open candidate".
 */

type Box = { x: number; y: number; w: number; h: number };
const phone = (name: string) => name === 'phone-390';
const H_SMALL = 32;
const H_PHONE = 48;
const NOT_HIRED = /^Not hired \d+$/;
const box = async (l: Locator): Promise<Box> => { const b = (await l.boundingBox())!; return { x: b.x, y: b.y, w: b.width, h: b.height }; };
/**
 * The height the design system sets (D-T-265.1): the border box, less the top and bottom border where the element sizes its content
 * box. A link drawn as a button (`a.pp-button`) is content-box in this app (the design system has no box-sizing reset, LESSONS
 * 13 Nov), so its border box is 2 px taller than a `button.pp-button` of the same size.
 */
const drawn = (l: Locator): Promise<number> => l.evaluate((e) => {
  const cs = getComputedStyle(e);
  return e.getBoundingClientRect().height - (cs.boxSizing === 'content-box' ? parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth) : 0);
});
const inside = (a: Box, o: Box) => a.x >= o.x - 0.5 && a.y >= o.y - 0.5 && a.x + a.w <= o.x + o.w + 0.5 && a.y + a.h <= o.y + o.h + 0.5;
const overlap = (a: Box, b: Box) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;

type HireFx = { signIn: Parameters<typeof enter>[1]; cognito: Parameters<typeof enter>[2]; modules: Parameters<typeof enter>[3]; hire: Parameters<typeof enter>[4] };
async function list(page: Page, fx: HireFx, path: string): Promise<void> {
  await enter(page, fx.signIn, fx.cognito, fx.modules, fx.hire, WHO.recruiterA);
  await page.goto(path);
  await quiet(page);
  await page.locator('main').getByRole('button', { name: W.moreFilters, exact: true }).waitFor();
  await page.locator('main').getByRole('table').first().waitFor();
}

/** Every visible small button in main: its words (or aria-label), whether icon-only or link-look, and its height. */
async function smallButtons(page: Page) {
  return page.locator('main').evaluate((m) => [...m.querySelectorAll<HTMLElement>('.pp-button--small')]
    .filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0; })
    .map((b) => ({
      words: (b.textContent ?? '').replace(/\s+/g, ' ').trim() || b.getAttribute('aria-label') || '',
      icon: b.classList.contains('pp-button--icon'), link: b.classList.contains('pp-button--link'),
      h: b.getBoundingClientRect().height - (getComputedStyle(b).boxSizing === 'content-box' ? parseFloat(getComputedStyle(b).borderTopWidth) + parseFloat(getComputedStyle(b).borderBottomWidth) : 0),
    })));
}

// ================================================================ Candidates and the Pipeline list

const SCREENS = [
  { name: 'Candidates', path: '/hire/candidates', notHired: false },
  { name: 'Pipeline list', path: '/hire/pipeline', notHired: true },
] as const;

for (const s of SCREENS) {
  todayTest.describe(`NH-265 ${s.name}`, () => {
    todayTest.beforeEach(() => todayTest.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.'));

    todayTest(`AC-265-1 ${s.name} at 390: More filters${s.notHired ? ' and Not hired' : ''} are 48 px tall, the same as the search box and the pickers`, async ({ page, signIn, cognito, modules, hire }, info) => {
      todayTest.skip(!phone(info.project.name), 'Phone only: AC-265-2 and AC-265-3 judge 1280.');
      await list(page, { signIn, cognito, modules, hire }, s.path);
      const m = page.locator('main');
      const got: Record<string, number> = {
        search: (await drawn(m.locator('.pp-text-field.pp-search').first())),
        Role: (await drawn(m.getByLabel('Role', { exact: true }).locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " pp-select ")][1]'))),
        'More filters': (await drawn(m.getByRole('button', { name: W.moreFilters, exact: true }))),
      };
      if (s.notHired) got['Not hired'] = (await drawn(m.getByRole('button', { name: NOT_HIRED })));
      for (const [k, h] of Object.entries(got)) expect(Math.abs(h - H_PHONE), `${k}: 48 px (${JSON.stringify(got)})`).toBeLessThanOrEqual(1);
    });

    todayTest(`AC-265-3 ${s.name}: a table row's icon-only "Open" stays 32 px at 390; at 1280 every small button is 32 px`, async ({ page, signIn, cognito, modules, hire }, info) => {
      await list(page, { signIn, cognito, modules, hire }, s.path);
      const open = page.locator('main').getByRole('table').first().getByRole('link', { name: /^Open / }).first();
      await expect(open, 'a row has its icon-only Open').toBeVisible();
      await expect(open).toHaveClass(/\bpp-button--icon\b/);
      expect(Math.abs((await drawn(open)) - H_SMALL), 'the row\'s icon-only Open: 32 px').toBeLessThanOrEqual(1);
      if (!phone(info.project.name)) {
        const all = await smallButtons(page);
        expect(all.length, 'there are small buttons to judge').toBeGreaterThan(1);
        expect(all.filter((b) => Math.abs(b.h - H_SMALL) > 1), 'at 1280 every small button is 32 px').toEqual([]);
      } else {
        const all = await smallButtons(page);
        expect(all.filter((b) => (b.icon || b.link) && Math.abs(b.h - H_SMALL) > 1), 'at 390 icon-only and link-look small buttons stay 32 px').toEqual([]);
      }
    });
  });
}

todayTest.describe('NH-265 Pipeline list at 1280', () => {
  todayTest.beforeEach(() => todayTest.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.'));

  todayTest('AC-265-2 Pipeline list at 1280: search, Role picker, More filters and Not hired are one height (within 1 px) and share one bottom edge; Not hired is a small button', async ({ page, signIn, cognito, modules, hire }, info) => {
    todayTest.skip(phone(info.project.name), 'Desktop only: AC-265-1 is the phone.');
    await list(page, { signIn, cognito, modules, hire }, '/hire/pipeline');
    const m = page.locator('main');
    const notHired = m.getByRole('button', { name: NOT_HIRED });
    await expect(notHired, 'Not hired is a small button (D-265.2)').toHaveClass(/\bpp-button--small\b/);
    const b: Record<string, Box> = {
      search: await box(m.locator('.pp-text-field.pp-search').first()),
      Role: await box(m.getByLabel('Role', { exact: true }).locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " pp-select ")][1]')),
      'More filters': await box(m.getByRole('button', { name: W.moreFilters, exact: true })),
      'Not hired': await box(notHired),
    };
    const at = JSON.stringify(b);
    const hs = [await drawn(m.locator('.pp-text-field.pp-search').first()), await drawn(m.getByLabel('Role', { exact: true }).locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " pp-select ")][1]')),
      await drawn(m.getByRole('button', { name: W.moreFilters, exact: true })), await drawn(notHired)];
    expect(Math.max(...hs) - Math.min(...hs), `one height (${at})`).toBeLessThanOrEqual(1);
    for (const [i, k] of Object.keys(b).entries()) expect(Math.abs(hs[i]! - H_SMALL), `${k}: 32 px (${at})`).toBeLessThanOrEqual(1);
    const bottoms = Object.values(b).map((x) => x.y + x.h);
    expect(Math.max(...bottoms) - Math.min(...bottoms), `one bottom edge (${at})`).toBeLessThanOrEqual(1);
  });
});

// ================================================================ Today rows

const OFFER_ID = 'offer-5e3a91c2-0000-4000-8000-000000000265';
function withOffer(tiles: Tile[]): Tile[] {
  return tiles.map((t) => (t.ruleId === 'RULE-APPROVAL-001' && t.company === 'A' ? ({ ...t, offer: { id: OFFER_ID, requestedBy: 'Lerato Mokoena', draftedByMe: false } } as Tile) : t));
}

todayTest.describe('NH-265 Today', () => {
  todayTest.beforeEach(() => todayTest.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.'));

  todayTest('AC-265-3 Today: "View all" (a link-look small button) stays 32 px at 390 and at 1280', async ({ page, signIn, cognito, modules, hire, flags }) => {
    flags!.tiles = withOffer(seedTiles());
    await enter(page, signIn, cognito, modules, hire, P.recruiter);
    await page.goto('/hr');
    await expect(rows(page).first()).toBeVisible();
    await quiet(page);
    const all = page.locator('main').getByRole('button', { name: /^View all \d+$/ });
    await expect(all, 'Today shows View all').toBeVisible();
    await expect(all).toHaveClass(/\bpp-button--link\b/);
    expect(Math.abs((await drawn(all)) - H_SMALL), 'View all: 32 px').toBeLessThanOrEqual(1);
  });

  todayTest('AC-265-4 Today rows: "Open offer" and "Open candidate" are 48 px at 390 (32 px at 1280) and sit inside their row, clear of the title, meta and lozenge', async ({ page, signIn, cognito, modules, hire, flags }, info) => {
    flags!.tiles = withOffer(seedTiles());
    await enter(page, signIn, cognito, modules, hire, P.recruiter);
    await page.goto('/hr');
    await expect(rows(page).first()).toBeVisible();
    await quiet(page);
    const more = page.locator('main').getByRole('button', { name: /^View all \d+$/ });
    if (await more.count()) await more.first().click();
    await page.evaluate(() => document.fonts.ready);
    const want = phone(info.project.name) ? H_PHONE : H_SMALL;
    const seen = { 'Open offer': 0, 'Open candidate': 0 };
    for (const r of await rows(page).all()) {
      await r.scrollIntoViewIfNeeded();
      const rb = await box(r);
      const parts: Record<string, Box> = {};
      for (const [k, sel] of [['title', '.pp-proposal__title'], ['meta', '.pp-proposal__meta'], ['lozenge', '.pp-lozenge']] as const) {
        const l = r.locator(sel).filter({ visible: true });
        if (await l.count()) parts[k] = await box(l.first());
      }
      for (const words of ['Open offer', 'Open candidate'] as const) {
        const btn = r.locator('a, button').filter({ hasText: new RegExp(`^\\s*${words}\\s*$`) });
        if (!(await btn.count())) continue;
        seen[words]++;
        const b = await box(btn.first());
        const h = await drawn(btn.first());
        const at = JSON.stringify({ button: b, drawn: h, row: rb, ...parts });
        expect(Math.abs(h - want), `${words}: ${want} px (${at})`).toBeLessThanOrEqual(1);
        expect(inside(b, rb), `${words}: inside its row (${at})`).toBe(true);
        for (const [k, p] of Object.entries(parts)) expect(overlap(b, p), `${words}: clear of the row's ${k} (${at})`).toBe(false);
      }
    }
    expect(seen['Open offer'], 'a row with Open offer was judged').toBeGreaterThan(0);
    expect(seen['Open candidate'], 'a row with Open candidate was judged').toBeGreaterThan(0);
  });
});

// ================================================================ Register employee, the confirmation step

const regTest = base.extend<{ api: RegistrationFake | null }>({
  api: async ({ context, baseURL }, use) => {
    if (ON_DEV) return use(null);
    const fake = new RegistrationFake(new URL(baseURL!).origin);
    fake.partners = threePartners(FAKE.hr.email);
    await fake.install(context);
    await use(fake);
  },
});

regTest.describe('NH-265 Register employee', () => {
  regTest.beforeEach(() => regTest.skip(ON_DEV, 'Runs in the no-backend run only: it needs the made-up API.'));

  regTest('AC-265-4 Register employee, confirmation step: the two "Edit" buttons are 48 px at 390 (32 px at 1280) and sit inside their card header, clear of the card title and the card edge', async ({ page, signIn, hr, api }, info) => {
    void api;
    const label = (name: string) => page.getByLabel(new RegExp(`^${name}`));
    const step = (n: number, words: string) => expect(page.locator('main li[aria-current="step"]')).toContainText(words, { timeout: 20_000 }).then(() => expect(page.locator('main li[aria-current="step"]')).toContainText(`Step ${n} of 4`));
    await page.goto('/hr/employees/new');
    await expect(signIn.email).toBeVisible();
    await signIn.signInAs(hr);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Register a new employee', { timeout: 20_000 });
    await label('First name').fill('Ayanda');
    await label('Last name').fill('Zulu');
    await label('Email address').fill('ayanda.zulu@mokoena.co.za');
    await label('Phone number').fill('072 555 0198');
    await page.getByRole('button', { name: 'Next: job and start date', exact: true }).click();
    await step(2, 'Job and start date');
    await label('Department').selectOption({ label: 'Engineering' });
    await label('Job title').fill('Software engineer');
    await label('Start date').fill('1 Dec 2026');
    await label('Start date').press('Tab');
    await page.getByRole('button', { name: 'Next: HR partner', exact: true }).click();
    await step(3, 'HR partner');
    await page.getByRole('button', { name: 'Next: check details', exact: true }).click();
    await step(4, 'Confirmation');
    await page.evaluate(() => document.fonts.ready);
    const want = phone(info.project.name) ? H_PHONE : H_SMALL;
    for (const name of ['Edit personal details', 'Edit job and start date']) {
      const btn = page.getByRole('button', { name, exact: true });
      await expect(btn, `${name} is there`).toBeVisible();
      await expect(btn, `${name}: a small text button (the word Edit, not icon-only)`).toHaveText('Edit');
      await btn.scrollIntoViewIfNeeded();
      const card = btn.locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " pp-card ")][1]');
      const header = card.locator('.pp-card__header').first();
      const title = card.locator('.pp-card__title').first();
      const [b, h, t, c] = [await box(btn), await box(header), await box(title), await box(card)];
      const dh = await drawn(btn);
      const at = JSON.stringify({ button: b, drawn: dh, header: h, title: t, card: c });
      expect(Math.abs(dh - want), `${name}: ${want} px (${at})`).toBeLessThanOrEqual(1);
      expect(inside(b, h), `${name}: inside the card header (${at})`).toBe(true);
      expect(inside(b, c), `${name}: inside the card (${at})`).toBe(true);
      expect(overlap(b, t), `${name}: clear of the card title (${at})`).toBe(false);
    }
  });
});
