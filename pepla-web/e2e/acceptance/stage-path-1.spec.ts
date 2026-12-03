import type { Locator, Page } from '@playwright/test';
import type { SignInPage } from './support/fixtures';
import type { CognitoFake } from './support/cognito-fake';
import type { ModulesFake } from './support/mod-02/modules-fake';
import { WHO, enter, iso, quiet, type HireFake } from './support/rec-ui/harness';
import { ON_DEV } from './support/fixtures';
import { addCand, daysInStage, expect, hiredOn, main, norm, openRecord, pathList, personHeader, test, type RecordFake } from './support/rec-ui-02/record';

/**
 * STAGE-PATH-1 · Candidate page: the hiring stages in one row on desktop (step 1 of 2). Child lock acceptance-lock/rec-ui-02.15.
 * Spec: onboarding-cards/stage-path-1/STAGE-PATH-1.md (AC-1 to AC-7). AC-7 is AC-R14 in rec-ui-02-record.spec.ts with record-kit.ts
 * captured again at the new kit ref; this file holds AC-1 to AC-6.
 *
 * On desktop the path is one row; on a phone it stays the vertical list it is today. Same words, same list, same states.
 * Every test runs at 1280 and 390 unless it says "desktop only" or "phone only". No-backend run only (the record stand-ins of
 * support/rec-ui-02/record.ts); no dev test (nothing here needs real sign-in, a new role, an encrypted table or company B).
 * The tests read the page's boxes and classes only: no file text, no number from a file.
 */

const phone = () => test.info().project.name === 'phone-390';
const desktopOnly = () => test.skip(phone(), 'Desktop only.');
const phoneOnly = () => test.skip(!phone(), 'Phone only.');
const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');

type Fx = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null; record: RecordFake | null };

const DAY = 86_400_000;
const HOUR = 3_600_000;
const BONGANI = 'cand-bongani';
const LABELS = ['Applied', 'Screening', 'Interview', 'Offer', 'Hired'];
const VERTICAL = 'pp-progress-tracker--vertical';

/** Bongani in Interview for 9 days (and an hour), as the kit draws him. */
function bongani9(hire: HireFake): void {
  const b = hire.world.cands.find((c) => c.id === BONGANI)!;
  b.stage_entered_at = iso(hire.world.now - 9 * DAY - HOUR);
}

async function openBongani(fx: Fx): Promise<void> {
  bongani9(fx.hire!);
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, WHO.recruiterA);
  await openRecord(fx.page, BONGANI);
  await expect(pathList(fx.page)).toBeVisible();
  await quiet(fx.page);
}

type Box = { top: number; left: number; right: number; bottom: number; width: number; height: number };
type StepRead = {
  li: Box; label: Box; meta: Box | null; marker: Box;
  done: boolean; current: boolean; ariaCurrent: string | null; icon: boolean; metaText: string;
};
type PathRead = { ol: Box; vertical: boolean; steps: StepRead[] };

/** The path as boxes (page coordinates) and states, read in one go. */
async function readRow(page: Page): Promise<PathRead> {
  return pathList(page).evaluate((ol) => {
    const box = (el: Element): Box => {
      const r = el.getBoundingClientRect();
      return { top: r.top + scrollY, left: r.left + scrollX, right: r.right + scrollX, bottom: r.bottom + scrollY, width: r.width, height: r.height };
    };
    return {
      ol: box(ol),
      vertical: ol.classList.contains('pp-progress-tracker--vertical'),
      steps: [...ol.querySelectorAll(':scope > li')].map((li) => {
        const meta = li.querySelector('.pp-progress-tracker__meta');
        return {
          li: box(li), label: box(li.querySelector('.pp-progress-tracker__label')!), meta: meta ? box(meta) : null,
          marker: box(li.querySelector('.pp-progress-tracker__marker')!),
          done: li.classList.contains('pp-progress-tracker__step--done'), current: li.classList.contains('pp-progress-tracker__step--current'),
          ariaCurrent: li.getAttribute('aria-current'), icon: !!li.querySelector('.pp-progress-tracker__marker svg'),
          metaText: (meta?.textContent ?? '').replace(/\s+/g, ' ').trim(),
        };
      }),
    };
  }) as Promise<PathRead>;
}

/** One row: n steps, same top, left edges rising in order, equal widths, every step inside the list, the list at most 120 px high. */
function expectOneRow(p: PathRead, n: number, where: string): void {
  expect(p.vertical, `${where}: the list is not drawn vertical`).toBe(false);
  expect(p.steps, `${where}: one item per stage`).toHaveLength(n);
  const [first] = p.steps;
  for (const [i, s] of p.steps.entries()) {
    expect(Math.abs(s.li.top - first!.li.top), `${where}: step ${i + 1} starts on the same line as the first`).toBeLessThanOrEqual(1);
    expect(Math.abs(s.li.width - first!.li.width), `${where}: step ${i + 1} is as wide as the first`).toBeLessThanOrEqual(2);
    if (i > 0) expect(s.li.left, `${where}: step ${i + 1} is right of step ${i}`).toBeGreaterThan(p.steps[i - 1]!.li.left + 1);
    expect(s.li.left, `${where}: step ${i + 1} starts inside the list`).toBeGreaterThanOrEqual(p.ol.left - 1);
    expect(s.li.right, `${where}: step ${i + 1} ends inside the list`).toBeLessThanOrEqual(p.ol.right + 1);
    expect(s.li.bottom, `${where}: step ${i + 1} ends inside the list`).toBeLessThanOrEqual(p.ol.bottom + 1);
  }
  expect(p.ol.height, `${where}: the row is at most 120 px high`).toBeLessThanOrEqual(120);
}

/** The text under a label sits below it and inside the same column. */
function expectMetaUnder(s: StepRead, words: string, where: string): void {
  expect(s.metaText, where).toBe(words);
  expect(s.meta, `${where}: has a text line`).not.toBeNull();
  expect(s.meta!.top, `${where}: the text is below the label`).toBeGreaterThanOrEqual(s.label.bottom - 1);
  expect(s.meta!.left, `${where}: the text starts inside its column`).toBeGreaterThanOrEqual(s.li.left - 1);
  expect(s.meta!.right, `${where}: the text ends inside its column`).toBeLessThanOrEqual(s.li.right + 1);
}

const upcoming = (s: StepRead) => !s.done && !s.current && s.ariaCurrent === null && !s.icon;

// ================================================================ AC-1 One row (desktop only)
test.describe('STAGE-PATH-1 AC-1 One row', () => {
  test.beforeEach(noBackendOnly);

  test('AC-1 At 1280 the hiring stages are one row: five steps side by side in kit order, equal widths, inside the list, at most 120 px high', async ({ page, signIn, cognito, modules, hire, record }) => {
    desktopOnly();
    await openBongani({ page, signIn, cognito, modules, hire, record });
    const p = await readRow(page);
    expectOneRow(p, 5, 'Bongani');
    expect(await pathList(page).locator(':scope > li .pp-progress-tracker__label').evaluateAll((ls) => ls.map((l) => {
      const c = l.cloneNode(true) as HTMLElement;
      c.querySelectorAll('.pp-progress-tracker__state').forEach((x) => x.remove());
      return (c.textContent ?? '').trim();
    })), 'kit order, left to right').toEqual(LABELS);
  });
});

// ================================================================ AC-2 States show (desktop only)
test.describe('STAGE-PATH-1 AC-2 States show', () => {
  test.beforeEach(noBackendOnly);

  test('AC-2 Bongani: Applied and Screening done with a tick, Interview current with "9 days in stage" under its label, Offer and Hired not started', async ({ page, signIn, cognito, modules, hire, record }) => {
    desktopOnly();
    await openBongani({ page, signIn, cognito, modules, hire, record });
    const p = await readRow(page);
    expectOneRow(p, 5, 'Bongani');
    const [applied, screening, interview, offer, hired] = p.steps;
    for (const [s, n] of [[applied, 'Applied'], [screening, 'Screening']] as const) {
      expect(s!.done && !s!.current && s!.icon && s!.ariaCurrent === null, `${n} is done with a tick in its marker`).toBe(true);
      expect(s!.meta, `${n} has no text line`).toBeNull();
    }
    expect(interview!.current && !interview!.done, 'Interview is the current step').toBe(true);
    expect(interview!.ariaCurrent).toBe('step');
    expectMetaUnder(interview!, daysInStage(9), 'Interview');
    for (const [s, n] of [[offer, 'Offer'], [hired, 'Hired']] as const) {
      expect(upcoming(s!), `${n} is not started: no state class, no icon, no aria-current`).toBe(true);
      expect(s!.meta, `${n} has no text line`).toBeNull();
    }
  });

  test('AC-2 Screening off: four columns, Applied done, Interview current with its days, Offer and Hired not started', async ({ page, signIn, cognito, modules, hire, record }) => {
    desktopOnly();
    hire!.world.options.A.screening = false;
    await openBongani({ page, signIn, cognito, modules, hire, record });
    const p = await readRow(page);
    expectOneRow(p, 4, 'Screening off');
    const [applied, interview, offer, hired] = p.steps;
    expect(applied!.done && applied!.icon && applied!.ariaCurrent === null, 'Applied is done with a tick').toBe(true);
    expect(interview!.current && interview!.ariaCurrent === 'step', 'Interview is current').toBe(true);
    expectMetaUnder(interview!, daysInStage(9), 'Interview');
    expect(upcoming(offer!) && upcoming(hired!), 'Offer and Hired are not started').toBe(true);
  });

  test('AC-2 Hired: five done steps in one row, "Hired {date}" under Hired, no step current', async ({ page, signIn, cognito, modules, hire, record }) => {
    desktopOnly();
    addCand(hire!, { id: 'cand-sp1-hired', name: 'Sibusiso Khoza', stage: 'HIRED', stage_entered_at: '2026-11-11T23:30:00.000Z', applied_at: '2026-10-05T08:00:00.000Z' });
    await enter(page, signIn, cognito, modules, hire, WHO.recruiterA);
    await openRecord(page, 'cand-sp1-hired');
    await quiet(page);
    const p = await readRow(page);
    expectOneRow(p, 5, 'Hired');
    for (const [i, s] of p.steps.entries()) {
      expect(s.done && s.icon && !s.current && s.ariaCurrent === null, `${LABELS[i]} is done with a tick and not current`).toBe(true);
      if (i < 4) expect(s.meta, `${LABELS[i]} has no text line`).toBeNull();
    }
    expectMetaUnder(p.steps[4]!, hiredOn('12 Nov 2026'), 'Hired');
  });

  test('AC-2 Not hired: five steps in one row, none done, none current, no text line', async ({ page, signIn, cognito, modules, hire, record }) => {
    desktopOnly();
    await enter(page, signIn, cognito, modules, hire, WHO.recruiterA);
    await openRecord(page, 'cand-nomvula');
    await quiet(page);
    const p = await readRow(page);
    expectOneRow(p, 5, 'Not hired');
    for (const [i, s] of p.steps.entries()) {
      expect(upcoming(s), `${LABELS[i]} is not started`).toBe(true);
      expect(s.meta, `${LABELS[i]} has no text line`).toBeNull();
    }
  });
});

// ================================================================ AC-3 No overflow (desktop only, 1280 and 768)
test.describe('STAGE-PATH-1 AC-3 No overflow', () => {
  test.beforeEach(noBackendOnly);

  test('AC-3 At 1280 and at 768 the row fits: no sideways scroll in the list or the page, no label or text line cut off, every label on screen', async ({ page, signIn, cognito, modules, hire, record }) => {
    desktopOnly();
    await openBongani({ page, signIn, cognito, modules, hire, record });
    for (const width of [1280, 768]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
      await quiet(page);
      const p = await readRow(page);
      expectOneRow(p, 5, `${width} wide`);
      const fit = await pathList(page).evaluate((ol) => ({
        ol: [ol.scrollWidth, ol.clientWidth],
        doc: [document.documentElement.scrollWidth, document.documentElement.clientWidth],
        cut: [...ol.querySelectorAll('.pp-progress-tracker__label, .pp-progress-tracker__meta')]
          .filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1)
          .map((e) => (e.textContent ?? '').trim()),
      }));
      expect(fit.ol[0], `${width}: the list does not scroll sideways`).toBeLessThanOrEqual(fit.ol[1]!);
      expect(fit.doc[0], `${width}: the page does not scroll sideways`).toBeLessThanOrEqual(fit.doc[1]!);
      expect(fit.cut, `${width}: no label or text line is cut off`).toEqual([]);
      const labels = pathList(page).locator('.pp-progress-tracker__label');
      await expect(labels).toHaveCount(5);
      for (let i = 0; i < 5; i++) await expect(labels.nth(i), `${width}: ${LABELS[i]} is fully on screen`).toBeInViewport({ ratio: 1 });
    }
  });
});

// ================================================================ AC-4 Nothing above is pushed down (desktop only)
test.describe('STAGE-PATH-1 AC-4 Nothing above is pushed down', () => {
  test.beforeEach(noBackendOnly);

  test('AC-4 At 1280 the breadcrumbs and person header stay where they are and the tabs start at least 100 px higher than with the vertical list', async ({ page, signIn, cognito, modules, hire, record }) => {
    desktopOnly();
    await openBongani({ page, signIn, cognito, modules, hire, record });
    const crumbs = main(page).locator('.pp-breadcrumbs').first();
    const tabs = main(page).getByRole('tablist').first();
    const boxes = async () => {
      const read = (l: Locator) => l.evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top + scrollY, left: r.left, width: r.width, height: r.height }; });
      return { crumbs: await read(crumbs), header: await read(personHeader(page)), tabs: await read(tabs) };
    };
    await expect(tabs).toBeVisible();
    const row = await boxes();
    // Today's look, made by the design system's own vertical class on the same list (no develop needed).
    await pathList(page).evaluate((ol, cls) => ol.classList.add(cls), VERTICAL);
    await expect(pathList(page)).toHaveClass(new RegExp(VERTICAL));
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const list = await boxes();
    for (const k of ['crumbs', 'header'] as const) {
      for (const d of ['top', 'left', 'width', 'height'] as const) {
        expect(Math.abs(row[k][d] - list[k][d]), `${k} ${d} is the same with the row and with the vertical list`).toBeLessThanOrEqual(1);
      }
    }
    expect(list.tabs.top - row.tabs.top, 'the tabs start at least 100 px higher with the row').toBeGreaterThanOrEqual(100);
  });
});

// ================================================================ AC-5 Phone unchanged (phone only)
test.describe('STAGE-PATH-1 AC-5 Phone unchanged', () => {
  test.beforeEach(noBackendOnly);

  test('AC-5 At 390 the path stays the vertical list: one step under the other, markers on one left edge, "9 days in stage" under Interview, no sideways scroll, first step on screen and not under the top bar', async ({ page, signIn, cognito, modules, hire, record }) => {
    phoneOnly();
    await openBongani({ page, signIn, cognito, modules, hire, record });
    const p = await readRow(page);
    expect(p.vertical, 'the list keeps the vertical class').toBe(true);
    expect(p.steps).toHaveLength(5);
    for (let i = 1; i < 5; i++) {
      expect(p.steps[i]!.li.top, `${LABELS[i]} starts below ${LABELS[i - 1]} ends`).toBeGreaterThanOrEqual(p.steps[i - 1]!.li.bottom - 1);
      expect(Math.abs(p.steps[i]!.marker.left - p.steps[0]!.marker.left), `${LABELS[i]}'s marker is on the same left edge`).toBeLessThanOrEqual(1);
    }
    expectMetaUnder(p.steps[2]!, daysInStage(9), 'Interview');
    const doc = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    expect(doc[0], 'the page does not scroll sideways').toBeLessThanOrEqual(doc[1]!);
    const first = pathList(page).locator(':scope > li').first();
    await first.scrollIntoViewIfNeeded();
    const seen = await first.evaluate((li) => {
      const r = li.getBoundingClientRect();
      const bar = document.querySelector('pp-top-navigation')?.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + Math.min(20, r.width / 2), r.top + Math.min(12, r.height / 2));
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: innerWidth, h: innerHeight, barBottom: bar ? bar.bottom : 0, own: !!hit && li.contains(hit) };
    });
    expect(seen.left, 'first step inside the screen (left)').toBeGreaterThanOrEqual(0);
    expect(seen.right, 'first step inside the screen (right)').toBeLessThanOrEqual(seen.w);
    expect(seen.bottom, 'first step inside the screen (bottom)').toBeLessThanOrEqual(seen.h);
    expect(seen.top, 'first step not under the top bar').toBeGreaterThanOrEqual(seen.barBottom - 1);
    expect(seen.own, 'first step not covered').toBe(true);
  });
});

// ================================================================ AC-6 Words and list stay (both widths)
test.describe('STAGE-PATH-1 AC-6 Words and list stay', () => {
  test.beforeEach(noBackendOnly);

  test('AC-6 One list named "Hiring stages" with today\'s item words, one aria-current, and nothing in it takes focus', async ({ page, signIn, cognito, modules, hire, record }) => {
    await openBongani({ page, signIn, cognito, modules, hire, record });
    const list = main(page).getByRole('list', { name: 'Hiring stages', exact: true });
    await expect(list).toHaveCount(1);
    const items = list.getByRole('listitem');
    expect((await items.allInnerTexts()).map(norm)).toEqual([
      'Done: Applied', 'Done: Screening', `Current step: Interview ${daysInStage(9)}`, 'Not started: Offer', 'Not started: Hired',
    ]);
    await expect(list.locator('[aria-current]')).toHaveCount(1);
    await expect(items.nth(2)).toHaveAttribute('aria-current', 'step');
    await expect(list.locator('.pp-progress-tracker__marker[aria-hidden="true"]')).toHaveCount(5);
    const focusable = await list.evaluate((ol) => [ol, ...ol.querySelectorAll('*')]
      .filter((e) => e.matches('a, button, input, select, textarea, summary, [tabindex], [contenteditable=""], [contenteditable="true"]'))
      .map((e) => e.outerHTML.slice(0, 80)));
    expect(focusable, 'no element in the path takes focus').toEqual([]);
  });
});
