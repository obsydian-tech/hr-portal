import type { Page } from '@playwright/test';
import { ON_DEV, expect, test as base } from './support/fixtures';
import { PersonCheckFake, SignUpFake, W, openDoor } from './support/nh-396-page/world';

/**
 * NH-508 · The person check is wider than the form on small phones (green, small). Lock acceptance-lock/nh-508.
 * Spec: onboarding-cards/specs/NH-508.md. Notes for the builder: cards/nh-508.md.
 *
 * The box is drawn in two places, the form and "Enter the code" after "Send a new code", and is judged in both. Every test sets its own
 * width before the page is opened, because the size is chosen when the box is drawn. Each runs in both browser set-ups (computer, phone).
 * The box judged is the one the stand-in draws at the sizes Cloudflare gives (support/nh-396-page/world.ts), never the part that holds it.
 * No test on pepla-dev: no key is set there, so no box is drawn. Nothing here calls Cloudflare, AWS, Bedrock or any paid AI.
 */

type Fixtures = { api: SignUpFake; check: PersonCheckFake };
const test = base.extend<Fixtures>({
  api: [async ({ context, baseURL }, use) => {
    const origin = new URL(baseURL!).origin;
    await openDoor(context, origin);
    const api = new SignUpFake(origin);
    await api.install(context);
    await use(api);
  }, { auto: true }],
  check: [async ({ context }, use) => { const c = new PersonCheckFake(); await c.install(context); await use(c); }, { auto: true }],
});
test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins.'));
test.use({ actionTimeout: 15_000 });

/** Widths where the fields have less than the 300 a wide box needs, and widths where they have it. */
const SMALL = [320, 360, 390, 393, 397];
const ROOM = [398, 768, 1280];
const SMALL_BOX = 140;
const WIDE_BOX = 65;

const heading = (p: Page) => p.getByRole('heading', { level: 1 });
const box = (p: Page) => p.locator('[data-person-check-widget]');
const answerOf = (p: Page) => box(p).locator('input');
const resend = (p: Page) => p.getByRole('button', { name: W.resend, exact: true });

async function openForm(page: Page, width: number): Promise<void> {
  await page.clock.install();
  await page.setViewportSize({ width, height: 844 });
  await page.goto('/get-started');
  await expect(heading(page)).toHaveText(W.heading, { timeout: 30_000 });
  await expect(box(page), 'the person check is drawn on the form').toHaveCount(1, { timeout: 15_000 });
}

/** Fills the form, sends it with the box's answer, and gives that answer back. */
async function toCode(page: Page): Promise<string> {
  await page.getByLabel(W.company, { exact: true }).fill('Marula Freight');
  await page.getByLabel(W.name, { exact: true }).fill('Naledi Khumalo');
  await page.getByLabel(W.email, { exact: true }).fill('naledi@marula-freight.example');
  await page.getByRole('checkbox').check();
  await expect(answerOf(page), 'the box answers').toHaveValue(/^person-/);
  const answer = await answerOf(page).inputValue();
  await page.getByRole('button', { name: W.send, exact: true }).click();
  await expect(heading(page)).toHaveText(W.codeHeading);
  return answer;
}

/**
 * Presses "Send a new code" and stops as soon as the box is drawn. The stand-in answers 60 ms later and the box then goes away, so the
 * clock is stopped first and moved by hand in steps of 10 ms; installing it is not enough, as it keeps running by itself.
 */
async function drawOnCode(page: Page): Promise<void> {
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 31_000);
  await expect.poll(async () => { await page.clock.runFor(100); return resend(page).isEnabled().catch(() => false); }, { message: 'a new code can be asked for' }).toBe(true);
  await expect(box(page), 'no box before it is asked for').toHaveCount(0);
  await resend(page).click();
  await expect.poll(async () => {
    if (await box(page).count()) return 1;
    await page.clock.runFor(10);
    return box(page).count();
  }, { message: 'the person check is drawn on "Enter the code"', intervals: [20] }).toBe(1);
}

/** Where the box, the fields and the white card sit now. */
async function measure(page: Page) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  // Up and down only: a page that has been moved sideways would show a box that is off the screen.
  await box(page).evaluate((b) => {
    b.scrollIntoView({ block: 'center', inline: 'nearest' });
    for (let p = b.parentElement; p; p = p.parentElement) p.scrollLeft = 0;
  });
  return page.evaluate(() => {
    const at = (e: Element) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, height: r.height, top: r.top, bottom: r.bottom }; };
    const drawn = document.querySelector('[data-person-check-widget]')!;
    const frame = document.querySelector('pp-sign-in-page')!;
    const root = document.documentElement;
    const b = at(drawn);
    // A box that is cut off or covered is not found at its own corners.
    const corners = [[b.left + 3, b.top + 3], [b.right - 3, b.top + 3], [b.left + 3, b.bottom - 3], [b.right - 3, b.bottom - 3]];
    return {
      box: b,
      field: at(document.querySelector('form input[type="text"]')!),
      card: at(document.querySelector('.pp-sign-in__card')!),
      cornersShown: corners.filter(([x, y]) => { const hit = document.elementFromPoint(x!, y!); return !!hit && drawn.contains(hit); }).length,
      pageSideways: root.scrollWidth - root.clientWidth,
      frameSideways: frame.scrollWidth - frame.clientWidth,
    };
  });
}
type Measured = Awaited<ReturnType<typeof measure>>;

function expectFits(m: Measured, width: number, where: string): void {
  const said = `box ${m.box.left} to ${m.box.right}, fields ${m.field.left} to ${m.field.right}, card ${m.card.left} to ${m.card.right}`;
  expect.soft(m.box.left >= 0 && m.box.right <= width, `${where}: the box is on the screen (${said})`).toBe(true);
  expect.soft(m.box.left >= m.card.left && m.box.right <= m.card.right, `${where}: the box is inside the white card (${said})`).toBe(true);
  expect.soft(m.box.left >= m.field.left - 1 && m.box.right <= m.field.right + 1, `${where}: the box is no wider than the fields (${said})`).toBe(true);
  expect.soft(Math.abs(m.box.height - SMALL_BOX), `${where}: it is the small box, ${SMALL_BOX} high (${m.box.height})`).toBeLessThanOrEqual(1);
  expect.soft(m.cornersShown, `${where}: all four corners of the box can be seen`).toBe(4);
}

/** Opens the form at this width and judges the box there, then on "Enter the code". */
async function inBothPlaces(page: Page, width: number, judge: (m: Measured, where: string) => void): Promise<void> {
  await openForm(page, width);
  judge(await measure(page), 'on the form');
  await toCode(page);
  await drawOnCode(page);
  judge(await measure(page), 'on "Enter the code"');
}

for (const width of SMALL) {
  test(`AC-1 at ${width} wide the box is on the screen, inside the white card and no wider than the fields, and it is the small box`, async ({ page }) => {
    await inBothPlaces(page, width, (m, where) => expectFits(m, width, where));
  });

  test(`AC-2 at ${width} wide nothing scrolls sideways, in the page or in the frame`, async ({ page }) => {
    await inBothPlaces(page, width, (m, where) => {
      expect.soft(m.pageSideways, `${where}: the page scrolls sideways`).toBeLessThanOrEqual(0);
      expect.soft(m.frameSideways, `${where}: the frame scrolls sideways`).toBeLessThanOrEqual(0);
    });
  });
}

for (const width of ROOM) {
  test(`AC-3 at ${width} wide nothing changes: the box is as wide as the fields and ${WIDE_BOX} high`, async ({ page }) => {
    await inBothPlaces(page, width, (m, where) => {
      expect.soft(Math.abs(m.box.left - m.field.left), `${where}: box from ${m.box.left}, fields from ${m.field.left}`).toBeLessThanOrEqual(1);
      expect.soft(Math.abs(m.box.right - m.field.right), `${where}: box to ${m.box.right}, fields to ${m.field.right}`).toBeLessThanOrEqual(1);
      expect.soft(Math.abs(m.box.height - WIDE_BOX), `${where}: the box is ${m.box.height} high`).toBeLessThanOrEqual(1);
      expect.soft(m.cornersShown, `${where}: all four corners of the box can be seen`).toBe(4);
    });
  });
}

test('AC-4 at 320 wide the box still works: its answer goes with "Send me a code", and "Send a new code" draws it again, sends one more start and takes it away', async ({ page, api }) => {
  await openForm(page, 320);
  const first = await toCode(page);
  expect(api.starts().map((c) => c.body?.['check']), 'one start, with the answer of the box').toEqual([first]);
  await drawOnCode(page);
  expect(api.starts().length, 'nothing is sent before the box answers').toBe(1);
  await expect.poll(async () => { await page.clock.runFor(100); return api.starts().length; }, { message: 'one more start' }).toBe(2);
  const second = String(api.starts()[1]!.body?.['check']);
  expect(second, 'with an answer of the box').toMatch(/^person-/);
  expect(second, 'and a new one, as each works once').not.toBe(first);
  await expect.poll(async () => { await page.clock.runFor(100); return box(page).count(); }, { message: 'the box goes away' }).toBe(0);
  await page.clock.runFor(2_000);
  expect(api.starts().length, 'one press, one start').toBe(2);
  await expect(heading(page)).toHaveText(W.codeHeading);
});

test('AC-4 at 320 wide "Use a different email" brings back the form with a box that fits', async ({ page }) => {
  await openForm(page, 320);
  await toCode(page);
  await page.getByRole('button', { name: W.different, exact: true }).click();
  await expect(heading(page)).toHaveText(W.heading);
  await expect(box(page), 'the box is drawn again').toHaveCount(1);
  await expect(answerOf(page), 'and answers').toHaveValue(/^person-/);
  expectFits(await measure(page), 320, 'back on the form');
});
