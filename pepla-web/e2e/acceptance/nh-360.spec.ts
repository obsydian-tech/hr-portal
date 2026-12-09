import type { Page } from '@playwright/test';
import { ON_DEV, test as base, expect } from './support/fixtures';
import { GuestFake, Watch, type GuestAnswer } from './support/rec-ui-03/guest-fake';

/**
 * NH-360 · The guest feedback page's thank-you line drops "your name". Green, standard lane.
 * Lock acceptance-lock/nh-360 (one commit with child locks int-ui-04.4, int-ui-04.2.1, nh-262.1, rec-ui-03.6, nh-302-help.1,
 * which move the older pins of the guest line to the new sentence). Spec: /mnt/project-files/onboarding-cards/specs/NH-360.md.
 * Notes: cards/nh-360.md.
 *
 * Iggie's wording (card tap 9 Dec 2026, "Drop the name part"): exactly "Thank you. Your feedback is saved with the time."
 * A guest's vote is saved without a name. The signed-in panel member's own page keeps its line (D-360.2); its locked tests
 * (support/rec-ui-03/own.ts, OW.done) still judge it, so this file does not.
 *
 * The page against REC-UI-03's fake scoring API (support/rec-ui-03/guest-fake.ts, used as it is), at 1280 and 390 wide.
 * No pepla-dev test (screen text only). Nothing calls Bedrock or any paid AI.
 */

const THANKS = 'Thank you. Your feedback is saved with the time.';
const OLD = 'Thank you. Your feedback is saved with your name and the time.';
const SUBMIT = 'Submit feedback';
const CRITERIA = [
  { key: 'forklift_safety', label: 'Forklift safety' },
  { key: 'route_planning', label: 'Route planning' },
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
const HEADING = 'Interview feedback for Bongani Mthembu';
const tok = (tag: string) => `${tag}${'x'.repeat(Math.max(0, 32 - tag.length))}`.replace(/[^A-Za-z0-9_-]/g, '_');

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

/** Every word the page shows or reads out: its text plus aria-label, title and alt values. */
async function pageWords(page: Page): Promise<string> {
  return page.evaluate(() => {
    const attrs = [...document.querySelectorAll('[aria-label],[title],[alt]')].flatMap((el) => ['aria-label', 'title', 'alt'].map((a) => el.getAttribute(a) ?? ''));
    return `${document.body.innerText}\n${attrs.join('\n')}`;
  });
}

async function openForm(page: Page, guest: GuestFake, token: string): Promise<void> {
  guest.add(token, ANSWER);
  await page.goto('about:blank');
  await page.goto(`/score#token=${encodeURIComponent(token)}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(HEADING);
  await expect(page.getByRole('slider')).toHaveCount(CRITERIA.length);
  await page.evaluate(() => document.fonts.ready);
}

async function fillAndSubmit(page: Page): Promise<void> {
  for (const c of CRITERIA) await page.getByRole('slider', { name: c.label, exact: true }).fill('4');
  const id = await page.getByRole('radio', { name: /^Yes\b/ }).getAttribute('id');
  const label = page.locator(`label[for="${id}"]`);
  if (phone()) await label.tap(); else await label.click();
  await page.getByRole('button', { name: SUBMIT, exact: true }).click();
}

test.describe('NH-360 guest thank-you line', () => {

  test('AC-1 After submit the guest page shows exactly the new thank-you line, once, under the same heading; not before submit', async ({ page, guest }) => {
    await openForm(page, guest!, tok('nh360ac1'));
    await expect(page.getByText(THANKS, { exact: true }), 'no thank-you line before submit').toHaveCount(0);
    await fillAndSubmit(page);
    const line = page.getByText(THANKS, { exact: true });
    await expect(line).toHaveCount(1);
    await expect(line).toBeVisible();
    expect((await line.innerText()).replace(/\s+/g, ' ').trim(), 'the element holds the sentence and nothing else').toBe(THANKS);
    await expect(page.getByRole('slider'), 'the form is gone').toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(HEADING);
    expect(guest!.posts(), 'one vote sent').toHaveLength(1);
  });

  test('AC-2 Neither the old sentence nor "your name" is on the guest page, on the form or after submit', async ({ page, guest }) => {
    await openForm(page, guest!, tok('nh360ac2'));
    const before = await pageWords(page);
    expect(before, 'form: no old sentence').not.toContain(OLD);
    expect(before.toLowerCase(), 'form: no "your name"').not.toContain('your name');
    await fillAndSubmit(page);
    await expect(page.getByRole('slider'), 'the form is gone').toHaveCount(0);
    await expect(page.locator('pp-sign-in-page p.pp-text').first(), 'the line after submit is drawn').toBeVisible();
    const after = await pageWords(page);
    expect(after, 'after submit: no old sentence').not.toContain(OLD);
    expect(after.toLowerCase(), 'after submit: no "your name"').not.toContain('your name');
    expect(after, 'after submit: the new line').toContain(THANKS);
  });

  test('AC-3 At 390 wide the thank-you line wraps inside the screen: fully visible, no sideways scroll', async ({ page, guest }) => {
    test.skip(!phone(), 'phone width only');
    await openForm(page, guest!, tok('nh360ac3'));
    await fillAndSubmit(page);
    const line = page.getByText(THANKS, { exact: true });
    await expect(line).toBeVisible();
    await line.scrollIntoViewIfNeeded();
    // The text's own box (a Range), not the element's: text that does not wrap spills past its element. The page scrolls inside
    // pp-sign-in-page (position fixed), so its sideways scroll is judged there as well as on the document.
    const m = await line.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const r = range.getBoundingClientRect();
      const d = document.documentElement;
      const frame = el.closest('pp-sign-in-page') as HTMLElement | null;
      return {
        left: r.left, right: r.right, top: r.top, bottom: r.bottom, vw: d.clientWidth, vh: window.innerHeight,
        scroll: Math.max(d.scrollWidth, document.body.scrollWidth), frame: frame ? frame.scrollWidth - frame.clientWidth : 0,
        own: (el as HTMLElement).scrollWidth - (el as HTMLElement).clientWidth,
      };
    });
    expect(m.left, 'text starts inside the screen').toBeGreaterThanOrEqual(0);
    expect(m.right, 'text ends inside the screen').toBeLessThanOrEqual(m.vw);
    expect(m.top, 'text top on screen').toBeGreaterThanOrEqual(0);
    expect(m.bottom, 'text bottom on screen').toBeLessThanOrEqual(m.vh);
    expect(m.own, 'the line itself is not cut or scrolled').toBeLessThanOrEqual(0);
    expect(m.frame, 'no sideways scroll inside the page frame').toBeLessThanOrEqual(0);
    expect(m.scroll, 'no sideways scroll on the page').toBeLessThanOrEqual(m.vw);
  });
});
