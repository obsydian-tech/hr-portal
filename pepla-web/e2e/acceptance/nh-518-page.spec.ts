import type { Locator, Page } from '@playwright/test';
import { ON_DEV, expect } from './support/fixtures';
import { sideways } from './support/nh-380-page/team';
import { P, enter, test as base, type World } from './support/nh-459/world';
import { watchErrors } from './support/rec-ui/harness';
import { AskFake, one } from './support/nh-462/ask-fake';

/**
 * NH-518 (green, small): after a saved "Yes" on an Ask HR answer the page says "Thanks for letting us know." under the buttons, and a screen reader hears it.
 * It is not shown while the save is on its way, nor when the save fails. Words approved by Iggie 31 Dec 2026 (DECISIONS). At 1280 and at 390.
 * No AWS and no AI: support/nh-462/ask-fake.ts answers the calls in the browser. Child lock in the same commit: nh-462.4 (nh-462-page AC-15 expected "no new
 * words" after "Yes"; it now expects the thank-you as the one new line).
 */
type Set_ = { w: World; page: Page; api: AskFake };
const test = base.extend<{ d: Set_ }>({
  d: async ({ w, page, context }, use) => {
    if (ON_DEV) return use(null as unknown as Set_);
    const api = new AskFake();
    await api.install(context);
    w.desk.mode = 'open-200';
    const errors = watchErrors(page);
    await use({ w, page, api });
    api.letGo();
    expect(errors, 'nothing goes wrong in the page').toEqual([]);
  },
});
test.beforeEach(() => { test.skip(ON_DEV, 'Runs before merge, with the stand-in.'); });

const THANKS = 'Thanks for letting us know.';
const WRONG = 'Something went wrong';
const main = (page: Page): Locator => page.locator('main');
const thanks = (page: Page): Locator => main(page).getByText(THANKS, { exact: true });
const yesOf = (page: Page): Locator => main(page).getByRole('button', { name: 'Yes', exact: true });
async function hop(page: Page, path: string): Promise<void> {
  await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate', { state: null })); }, path);
}
async function start(d: Set_, id: string): Promise<void> {
  await enter(d.w, P.employee);
  d.api.clear();
  await hop(d.page, `/ask-hr/answers/${id}`);
  await expect(d.page.locator('main h1')).toHaveCount(1);
  await expect(yesOf(d.page)).toBeVisible();
}

test.describe('AC-1: the thank-you after "Yes"', () => {
  test('shows only once the save has come back, once, under the buttons, announced as a status', async ({ d }) => {
    const { page, api } = d;
    api.desk.answers = [one('q1')];
    await start(d, 'q1');
    await expect(thanks(page), 'not before').toHaveCount(0);
    // The status region is on the page, empty, before the words arrive; one that appears with them may not be read out.
    const waiting = await main(page).locator('pp-card [role="status"], pp-card [aria-live="polite"]').elementHandle({ timeout: 2000 });
    api.hold((s) => s.name === 'helped');
    await yesOf(page).dblclick();
    await expect(yesOf(page)).toHaveAttribute('aria-pressed', 'true');
    await page.waitForTimeout(300);
    await expect(thanks(page), 'not while the save is on its way').toHaveCount(0);
    api.letGo();
    await expect(thanks(page)).toHaveCount(1);
    await expect(thanks(page)).toBeVisible();
    // Under the buttons.
    const yes = (await yesOf(page).boundingBox())!;
    const no = (await main(page).getByRole('link', { name: 'No, ask HR', exact: true }).boundingBox())!;
    const t = (await thanks(page).boundingBox())!;
    expect(t.y, 'under "Yes"').toBeGreaterThanOrEqual(yes.y + yes.height - 1);
    expect(t.y, 'under "No, ask HR"').toBeGreaterThanOrEqual(no.y + no.height - 1);
    // A screen reader hears it: a polite status region that holds the line.
    const region = main(page).locator('[role="status"], [aria-live="polite"]').filter({ hasText: THANKS });
    await expect(region, 'announced').toHaveCount(1);
    expect(await region.evaluate((el, was) => el === was, waiting), 'the region that was already there').toBe(true);
    // Whole and uncovered.
    await thanks(page).scrollIntoViewIfNeeded();
    expect(await thanks(page).evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + 4, r.top + r.height / 2);
      return { clipped: el.scrollHeight > el.clientHeight + 1, covered: !hit || !el.contains(hit) };
    }), 'whole and in the open').toEqual({ clipped: false, covered: false });
    await yesOf(page).click({ force: true });
    await page.waitForTimeout(400);
    await expect(thanks(page), 'still one').toHaveCount(1);
    expect(api.of('helped').length, 'one call').toBe(1);
    expect(await sideways(page), 'nothing off the side').toBeLessThanOrEqual(0);
    await expect(thanks(page), 'in sight').toBeInViewport();
  });

  test('is not shown when the save fails; the failure words stay as they are; a second try that works shows it', async ({ d }) => {
    const { page, api } = d;
    api.desk.answers = [one('q1')];
    await start(d, 'q1');
    for (const what of ['error', 'offline'] as const) {
      api.trouble('helped', what);
      await yesOf(page).click();
      await expect(main(page).getByText(WRONG, { exact: true }), what).toBeVisible();
      await expect(yesOf(page), what).toHaveAttribute('aria-pressed', 'false');
      await page.waitForTimeout(300);
      await expect(thanks(page), `${what}: no thank-you`).toHaveCount(0);
    }
    await yesOf(page).click();
    await expect(thanks(page)).toBeVisible();
    await expect(main(page).getByText(WRONG, { exact: true }), 'the failure words go').toHaveCount(0);
  });

  test('is not shown when the save is refused for a person with no record (403 NO_RECORD); their line shows instead', async ({ d }) => {
    const { page, api } = d;
    api.desk.answers = [one('q1')];
    await start(d, 'q1');
    api.trouble('helped', 'refused');
    await yesOf(page).click();
    await expect(main(page).getByText("We can't find your record. Ask your HR team.", { exact: true })).toBeVisible();
    await expect(yesOf(page)).toHaveAttribute('aria-pressed', 'false');
    await page.waitForTimeout(300);
    await expect(thanks(page), 'no thank-you').toHaveCount(0);
    await yesOf(page).click();
    await expect(thanks(page), 'a try that works thanks').toBeVisible();
  });

  test('a save that comes back after another answer was opened does not thank on that answer', async ({ d }) => {
    const { page, api } = d;
    api.desk.answers = [one('q1'), one('q2')];
    await start(d, 'q1');
    api.hold((s) => s.name === 'helped');
    await yesOf(page).click();
    await hop(page, '/ask-hr/answers/q2');
    await expect(yesOf(page)).toHaveAttribute('aria-pressed', 'false');
    api.letGo();
    await page.waitForTimeout(500);
    await expect(thanks(page), 'q2 has none').toHaveCount(0);
    await yesOf(page).click();
    await expect(thanks(page), 'q2 thanks for its own "Yes"').toBeVisible();
  });

  test('belongs to the answer it was said on: another answer opened afterwards does not carry it', async ({ d }) => {
    const { page, api } = d;
    api.desk.answers = [one('q1'), one('q2')];
    await start(d, 'q1');
    await yesOf(page).click();
    await expect(thanks(page)).toBeVisible();
    await hop(page, '/ask-hr/answers/q2');
    await expect(page.locator('main h1')).toHaveText(/./);
    await expect(yesOf(page)).toHaveAttribute('aria-pressed', 'false');
    await expect(thanks(page), 'q2 has none').toHaveCount(0);
  });
});
