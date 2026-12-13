import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Page } from '@playwright/test';
import { ON_DEV, avatarButton, type SignInPage } from './support/fixtures';
import type { CognitoFake } from './support/cognito-fake';
import type { ModulesFake } from './support/mod-02/modules-fake';
import { openNav } from './support/mod-02/shell-snapshot';
import { COMPANY_ID, WHO, companyIdIn, enter, iso, quiet, type HireFake } from './support/rec-ui/harness';
import { RW, addCand, main, nextStepCard, openRecord, personHeader, readHeader, tabNames, titleOf, type RecordFake } from './support/rec-ui-02/record';
import { ANY_MUST, waitOn } from './support/rec-ui-02/pending';
import {
  BANNED_7, CODES, W7, expect, lineCount, lineOf, repliedButton, sast, statusRegion, test, type RepliedFake, type Refusal7,
} from './support/rec-ui-07/replied';

/**
 * REC-UI-07 · "Candidate replied" button and "Last heard from" line on the candidate record. Jira NH-308 (epic NH-223, green). Lock
 * acceptance-lock/rec-ui-07, one squashed commit. Spec: onboarding-cards/specs/REC-UI-07.md (R-1 to R-7, AC-1 to AC-10), its checks
 * REC-UI-07-spec-check.md (F-1 to F-6, S-1 to S-11) and -round2.md. Backend: REC-17 (NH-307, PR 585, develop 82a7e18). Where the spec is
 * silent, cards/rec-ui-07.md says what these tests take (D-T-07.1 and on).
 *
 * The screen tests run the app against the record fake (support/rec-ui-02/record.ts) wrapped to carry `last_heard_from`, and a fake of
 * `POST /v1/candidates/{id}/replied` (support/rec-ui-07/replied.ts), at 1280 and 390 wide, page time 19 Nov 2026 10:00 in Johannesburg
 * (the harness clock). The date a press answers is always a day the clock is not on, so a page that writes "today" itself is caught. AC-7
 * reads the page's source once, at 1280. AC-10 runs on pepla-dev only (seeded by scripts/ci/seed-dev.py seed_rec_ui_07). Words are the
 * spec's only: "Last heard from {date}", "Candidate replied", plus the existing "Your change could not be saved. Try again." and "This
 * candidate could not be found.". No test calls Bedrock or any paid AI.
 */

const phone = () => test.info().project.name === 'phone-390';
const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
const once = () => {
  test.skip(ON_DEV, 'No-backend run only: it reads files.');
  test.skip(test.info().project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

type Fx = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null; record: RecordFake | null; replied: RepliedFake | null };

const BONGANI = 'cand-bongani';
const AT = '2026-11-24T10:00:00.000Z'; // 24 Nov 2026 in Johannesburg
const AT_LATE = '2026-11-24T22:30:00.000Z'; // 25 Nov in Johannesburg, 24 Nov in UTC
const ANSWER = '2026-11-28T08:15:00.000Z'; // 28 Nov: the page clock is on 19 Nov
const OLDER = '2026-11-22T07:00:00.000Z'; // older than the line shown
const LATER = '2026-11-27T12:00:00.000Z';

async function asRecruiter(fx: Fx, who = WHO.recruiterA): Promise<void> {
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, who);
}
const candOf = (hire: HireFake, id: string) => hire.world.cands.find((c) => c.id === id)!;
/** Opens a record whose line is drawn and waits for it. */
async function openWithLine(fx: Fx, id = BONGANI, at = AT): Promise<void> {
  fx.replied!.setHeard(id, at);
  await openRecord(fx.page, id);
  await expect(statusRegion(fx.page)).toBeVisible();
  await quiet(fx.page);
}
const message = (page: Page) => main(page).getByText(W7.saveFail, { exact: true });
const busy = (page: Page) => repliedButton(page).evaluate((b) => ({ busy: b.getAttribute('aria-busy'), disabledLook: b.getAttribute('aria-disabled'), disabledAttr: b.hasAttribute('disabled') }));
const focusOnButton = (page: Page) => page.evaluate(() => (document.activeElement?.textContent ?? '').replace(/\s+/g, ' ').trim() === 'Candidate replied' && document.activeElement?.tagName === 'BUTTON');
const bodyText = (page: Page) => page.locator('body').innerText();

// ================================================================ AC-1 The line (R-1)
test.describe('AC-1 The line', () => {
  test.beforeEach(noBackendOnly);

  test('AC-1 With last_heard_from.at at 24 Nov 2026 10:00 UTC the Overview shows exactly "Last heard from 24 Nov 2026", once; at 22:30 UTC it shows 25 Nov (the Johannesburg day, not UTC)', async ({ page, signIn, cognito, modules, hire, record, replied }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, replied };
    await asRecruiter(fx);
    await openWithLine(fx, BONGANI, AT);
    await expect(statusRegion(page)).toHaveText('Last heard from 24 Nov 2026');
    expect(await lineCount(page), 'the words "Last heard from" are drawn once').toBe(1);
    await expect(lineOf(page)).toHaveCount(1);
    await openWithLine(fx, BONGANI, AT_LATE);
    await expect(statusRegion(page)).toHaveText('Last heard from 25 Nov 2026');
    expect(await lineCount(page)).toBe(1);
    expect(await main(page).innerText()).not.toContain('24 Nov 2026');
  });

  test('AC-1 The source of the contact is never drawn, whichever of the four codes the answer carries', async ({ page, signIn, cognito, modules, hire, record, replied }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, replied };
    await asRecruiter(fx);
    for (const source of CODES) {
      replied!.setHeard(BONGANI, AT, source);
      await openRecord(page, BONGANI);
      await expect(statusRegion(page)).toHaveText('Last heard from 24 Nov 2026');
      await quiet(page);
      const text = await bodyText(page);
      const html = await page.content();
      expect(text, `${source}: no code or its words in the text`).not.toMatch(/OFFER_ANSWERED|INTERVIEW_DONE|HR_RECORDED|offer answered|interview done|HR recorded|recorded by HR|\bsource\s*:\s*(APPLIED|HR)/i);
      expect(text, `${source}: the code APPLIED is not drawn (the path says "Applied" and that is not the code)`).not.toMatch(/\bAPPLIED\b/);
      for (const c of ['OFFER_ANSWERED', 'INTERVIEW_DONE', 'HR_RECORDED']) expect(html, `${source}: ${c} is in no attribute either`).not.toContain(c);
    }
  });

  test('AC-1 The line shows on the Overview only: not on the Interviews, Notes or Offer tab', async ({ page, signIn, cognito, modules, hire, record, replied }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, replied };
    await asRecruiter(fx);
    await openWithLine(fx);
    const names = await tabNames(page);
    const others = names.filter((n) => !/^Overview\b/.test(n));
    expect(others.length, `the record has tabs besides the Overview (${names.join(', ')})`).toBeGreaterThan(0);
    for (const n of others) {
      await main(page).getByRole('tab', { name: new RegExp(`^${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }).first().click();
      await quiet(page);
      expect(await lineCount(page), `the "${n}" tab draws no "Last heard from"`).toBe(0);
      await expect(repliedButton(page), `the "${n}" tab draws no button`).toHaveCount(0);
    }
    await main(page).getByRole('tab', { name: /^Overview/ }).first().click();
    await expect(statusRegion(page)).toHaveText('Last heard from 24 Nov 2026');
  });
});

// ================================================================ AC-2 Absent when not sent (R-1.1)
test.describe('AC-2 Absent when not sent', () => {
  test.beforeEach(noBackendOnly);

  const nothingDrawn = async (page: Page, where: string) => {
    await expect(personHeader(page), `${where}: the record itself is drawn`).toBeVisible();
    await quiet(page);
    expect(await lineCount(page), `${where}: no line`).toBe(0);
    await expect(repliedButton(page), `${where}: no button`).toHaveCount(0);
    expect(await main(page).innerText(), `${where}: no "null", "undefined" or "Invalid Date"`).not.toMatch(/\b(null|undefined|NaN|Invalid Date)\b/);
    expect(await main(page).innerText(), `${where}: no empty label`).not.toMatch(/Last heard from\s*$/m);
  };

  test('AC-2 A record answer with no last_heard_from (a panel-shaped answer, and every older fake) draws no line and no button, on every open stage', async ({ page, signIn, cognito, modules, hire, record, replied }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, replied };
    await asRecruiter(fx);
    for (const id of [BONGANI, 'cand-amahle', 'cand-tariro', 'cand-kagiso']) {
      await openRecord(page, id);
      await nothingDrawn(page, id);
    }
  });

  test('AC-2 A last_heard_from whose date does not parse ("", "nope"), is null, or has no "at" draws neither the line nor the button', async ({ page, signIn, cognito, modules, hire, record, replied }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, replied };
    await asRecruiter(fx);
    const c = candOf(hire!, BONGANI);
    const shapes: Array<[string, unknown]> = [
      ['an empty date', { at: '', source: 'APPLIED' }], ['"nope"', { at: 'nope', source: 'APPLIED' }], ['null', null], ['no at', { source: 'APPLIED' }], ['a date held as a number', { at: 12 }],
    ];
    for (const [label, value] of shapes) {
      // Sent whole (the file's checker is not asked: this answer is wrong on purpose).
      record!.refuse({ status: 200, body: { ...record!.recordOf(c), last_heard_from: value }, id: BONGANI });
      await openRecord(page, BONGANI);
      await nothingDrawn(page, label);
    }
  });
});

test.describe('AC-2 Moving inside the app', () => {
  test.beforeEach(noBackendOnly);

  test('AC-2 Moving inside the app (pushState and popstate, no reload) from a candidate whose line is drawn to one whose answer has no last_heard_from leaves no line and no button: nothing of the first candidate stays', async ({ page, signIn, cognito, modules, hire, record, replied }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, replied };
    await asRecruiter(fx);
    await openWithLine(fx);
    await page.evaluate(() => { (window as unknown as { __kept: number }).__kept = 1; });
    await page.evaluate((id) => { history.pushState({}, '', `/hire/candidates/${id}`); dispatchEvent(new PopStateEvent('popstate', { state: {} })); }, 'cand-amahle');
    await expect.poll(async () => (await personHeader(page).count()) && (await readHeader(page)).name).toBe('Amahle Dlamini');
    await quiet(page);
    expect(await page.evaluate(() => (window as unknown as { __kept?: number }).__kept), 'no reload').toBe(1);
    expect(await lineCount(page), 'no line of the last candidate').toBe(0);
    await expect(repliedButton(page)).toHaveCount(0);
    expect(await main(page).innerText()).not.toContain('24 Nov 2026');
  });
});

// ================================================================ AC-3 When the button shows (R-2)
test.describe('AC-3 When the button shows', () => {
  test.beforeEach(noBackendOnly);

  test('AC-3 "Candidate replied" is present on Applied, Screening, Interview, Offer and on an open stage whose Not hired waits for confirmation; absent on Hired and Not hired, where the line is still drawn', async ({ page, signIn, cognito, modules, hire, record, replied }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, replied };
    addCand(hire!, { id: 'cand-hired-7', name: 'Sibusiso Khoza', stage: 'HIRED', stage_entered_at: iso(hire!.world.now - 3 * 86_400_000) });
    waitOn(candOf(hire!, 'cand-tendai'), { kind: 'HR' });
    await asRecruiter(fx);
    const cases: Array<[string, string, boolean]> = [
      ['Applied', 'cand-amahle', true], ['Screening', 'cand-tariro', true], ['Interview', BONGANI, true], ['Offer', 'cand-kagiso', true],
      ['Interview with a Not hired waiting for confirmation', 'cand-tendai', true], ['Hired', 'cand-hired-7', false], ['Not hired', 'cand-nomvula', false],
    ];
    for (const [label, id, shows] of cases) {
      replied!.setHeard(id, AT);
      await openRecord(page, id);
      await expect(statusRegion(page), `${label}: the line is drawn on every stage`).toHaveText('Last heard from 24 Nov 2026');
      await quiet(page);
      await expect(repliedButton(page), `${label}: the button ${shows ? 'shows' : 'is absent'}`).toHaveCount(shows ? 1 : 0);
      if (id === 'cand-tendai') await expect(main(page).getByText(ANY_MUST).first(), 'the waiting decision reached the page').toBeVisible();
    }
  });

  test('AC-3 The button is a normal secondary button: a `button` named exactly "Candidate replied", default appearance (not primary, danger or agent), no icon, large at 390 and medium at 1280', async ({ page, signIn, cognito, modules, hire, record, replied }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, replied };
    await asRecruiter(fx);
    await openWithLine(fx);
    await expect(repliedButton(page)).toHaveCount(1);
    const b = await repliedButton(page).evaluate((el) => ({ tag: el.tagName, type: el.getAttribute('type'), classes: [...el.classList], svg: el.querySelectorAll('svg').length, text: (el.textContent ?? '').replace(/\s+/g, ' ').trim() }));
    expect(b.tag).toBe('BUTTON');
    expect(b.text).toBe('Candidate replied');
    expect(b.svg, 'no icon').toBe(0);
    expect(b.classes.filter((c) => /^pp-button--/.test(c) && c !== 'pp-button--large' && c !== 'pp-button--default'), 'default appearance: no primary, danger, agent, icon or block modifier').toEqual([]);
    expect(b.classes.includes('pp-button--large'), phone() ? 'large at 390 (48 px)' : 'medium above the phone width').toBe(phone());
  });
});

// ================================================================ AC-4 One press (R-4)
test.describe('AC-4 One press', () => {
  test.beforeEach(noBackendOnly);

  test('AC-4 A press sends exactly one bodiless POST /v1/candidates/{id}/replied: no Content-Type, no Idempotency-Key, no company in path, query or headers; in flight the button is aria-busy and aria-disabled (never disabled) and keeps focus; a second press by Enter, Space or a forced click sends nothing; the line takes the answer\'s date and not the browser clock', async ({ page, signIn, cognito, modules, hire, record, replied }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, replied };
    await asRecruiter(fx);
    await openWithLine(fx);
    replied!.answer = { at: ANSWER, source: 'HR_RECORDED' };
    const readsBefore = record!.reads(BONGANI).length;
    const textBefore = await bodyText(page);
    const liveBefore = await page.locator('[role="alert"], [aria-live], .pp-toast, .pp-section-message').count();
    const nodeBefore = await statusRegion(page).elementHandle();
    const button = repliedButton(page);
    await button.focus();
    expect(await focusOnButton(page), 'focus is on the button before').toBe(true);

    replied!.refuse({ hold: true });
    await button.click();
    await expect.poll(() => replied!.heldCount, { message: 'the press is on its way' }).toBe(1);
    // In flight.
    await expect.poll(async () => (await busy(page)).busy, { message: 'the working state shows while the answer is out' }).toBe('true');
    expect(await busy(page), 'working state while the answer is out').toEqual({ busy: 'true', disabledLook: 'true', disabledAttr: false });
    expect(await focusOnButton(page), 'focus stays on the button while it works').toBe(true);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    await button.dispatchEvent('click'); // straight to the handler, whatever the kit's CSS does with the pointer
    expect(await focusOnButton(page), 'focus stays on the button after those presses').toBe(true);
    await button.click({ force: true }); // by the mouse: a working button may let the click through to what is under it, which moves focus (D-T-07.4)
    await page.waitForTimeout(400);
    await button.focus();
    expect(replied!.of(BONGANI).length, 'a second press by Enter, Space or a forced click sends nothing').toBe(1);
    await expect(statusRegion(page), 'the line has not changed yet').toHaveText('Last heard from 24 Nov 2026');

    replied!.release();
    await expect(statusRegion(page)).toHaveText('Last heard from 28 Nov 2026');
    await expect.poll(async () => (await busy(page)).busy).toBeNull();
    expect(await busy(page), 'enabled again').toEqual({ busy: null, disabledLook: null, disabledAttr: false });
    expect(await focusOnButton(page), 'focus is on the button after').toBe(true);
    await quiet(page);

    // The request, read as the page really sent it.
    const sent = replied!.of(BONGANI);
    expect(sent.length, 'one request in all').toBe(1);
    const call = sent[0]!;
    expect(call.method).toBe('POST');
    expect(new URL(`http://x${call.path}`).pathname.endsWith(`/v1/candidates/${BONGANI}/replied`)).toBe(true);
    expect(call.path.split('/v1/')[1], 'the path holds the candidate id only').toBe(`candidates/${BONGANI}/replied`);
    expect(call.query, 'no query').toEqual({});
    expect(call.hasBody, 'no body').toBe(false);
    expect(call.body).toBeNull();
    expect(Object.keys(call.headers), 'no Content-Type (there is no body)').not.toContain('content-type');
    expect(Object.keys(call.headers), 'no Idempotency-Key (the route reads none and the API does not allow it for this route)').not.toContain('idempotency-key');
    expect(call.idempotencyKey).toBeNull();
    expect(companyIdIn(call), 'no company id, company key or company header').toEqual([]);
    for (const id of Object.values(COMPANY_ID)) expect(call.raw).not.toContain(id);
    expect(call.status).toBe(200);
    // The line took the answer's date, from the same node; no second read of the record; nothing new said.
    expect(record!.reads(BONGANI).length - readsBefore, 'no second GET of the record').toBe(0);
    const nodeAfter = await statusRegion(page).elementHandle();
    expect(await page.evaluate(([a, b]) => a === b, [nodeBefore, nodeAfter] as const), 'the polite region is the same DOM node before and after, so a screen reader hears the change').toBe(true);
    expect(await statusRegion(page).getAttribute('role')).toBe('status');
    expect((await bodyText(page)).replace('28 Nov 2026', '24 Nov 2026'), 'the page says nothing new: no message, no toast, no new words').toBe(textBefore);
    expect(await page.locator('[role="alert"], [aria-live], .pp-toast, .pp-section-message').count(), 'no new message or live region').toBe(liveBefore);

    // An answer older than the line shown is shown as the answer says; the keyboard works too.
    replied!.answer = { at: OLDER, source: 'HR_RECORDED' };
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(statusRegion(page)).toHaveText('Last heard from 22 Nov 2026');
    expect(replied!.of(BONGANI).length, 'two presses, two requests').toBe(2);
    expect(replied!.of(BONGANI).every((c) => !c.hasBody && c.idempotencyKey === null)).toBe(true);
    expect(record!.reads(BONGANI).length - readsBefore, 'still no second GET of the record').toBe(0);
  });
});

// ================================================================ AC-5 Failures (R-4.5)
test.describe('AC-5 Failures', () => {
  test.beforeEach(noBackendOnly);

  const FAILS: Array<[string, Refusal7]> = [
    ['no answer (the network drops)', { abort: true }],
    ['401', { status: 401, body: { message: 'Unauthorized' } }],
    ['403', { status: 403, body: { error: 'Forbidden' } }],
    ['500', { status: 500, body: { error: 'Internal Server Error' } }],
    ['a 200 with no last_heard_from', { status: 200, body: {} }],
    ['a 200 whose last_heard_from has no usable date', { status: 200, body: { last_heard_from: { at: 'nope', source: 'HR_RECORDED' } } }],
  ];
  for (const [label, refusal] of FAILS) {
    test(`AC-5 ${label}: the line is unchanged, the button is enabled again, "Your change could not be saved. Try again." shows once, the record is not read again; a later press on a good answer works and clears the message`, async ({ page, signIn, cognito, modules, hire, record, replied }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, replied };
      await asRecruiter(fx);
      await openWithLine(fx);
      const reads = record!.reads(BONGANI).length;
      replied!.refuse(refusal);
      await repliedButton(page).click();
      await expect(message(page), 'the existing message shows once').toHaveCount(1);
      await expect(statusRegion(page), 'the line is unchanged').toHaveText('Last heard from 24 Nov 2026');
      await expect(repliedButton(page)).toBeEnabled();
      expect(await busy(page), 'enabled again').toEqual({ busy: null, disabledLook: null, disabledAttr: false });
      await page.waitForTimeout(400);
      expect(record!.reads(BONGANI).length - reads, 'only a 404 or a 409 reads the record again').toBe(0);
      expect(await lineCount(page)).toBe(1);
      expect(await main(page).innerText()).not.toMatch(/\b(null|undefined|NaN|Invalid Date)\b/);
      // Pressing again after a failure works, and the old message goes.
      replied!.answer = { at: LATER, source: 'HR_RECORDED' };
      await repliedButton(page).click();
      await expect(statusRegion(page)).toHaveText('Last heard from 27 Nov 2026');
      await expect(message(page), 'the message is gone after a good press').toHaveCount(0);
      expect(replied!.of(BONGANI).length).toBe(2);
    });
  }

  test('AC-5 409 CANDIDATE_CLOSED: the same message shows and the record is read once more; the re-read says Hired, so the button is gone and the line stays', async ({ page, signIn, cognito, modules, hire, record, replied }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, replied };
    await asRecruiter(fx);
    await openWithLine(fx);
    const reads = record!.reads(BONGANI).length;
    candOf(hire!, BONGANI).stage = 'HIRED'; // what the re-read will say; the page has not read it yet
    replied!.refuse({ status: 409, body: { error: 'Conflict', code: 'CANDIDATE_CLOSED' } });
    await repliedButton(page).click();
    await expect(message(page)).toHaveCount(1);
    await expect.poll(() => record!.reads(BONGANI).length - reads).toBe(1);
    await expect(repliedButton(page), 'the button goes').toHaveCount(0);
    await expect(statusRegion(page), 'the line stays').toHaveText('Last heard from 24 Nov 2026');
    await page.waitForTimeout(500);
    expect(record!.reads(BONGANI).length - reads, 'read once, not twice').toBe(1);
    expect((await readHeader(page)).lozenge?.words).toBe(RW.hired);
  });

  test('AC-5 404: the record is read once more and only "This candidate could not be found." shows: not the record, not the line, not "Your change could not be saved. Try again."', async ({ page, signIn, cognito, modules, hire, record, replied }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, replied };
    await asRecruiter(fx);
    await openWithLine(fx);
    const reads = record!.reads(BONGANI).length;
    replied!.refuse({ status: 404, body: { error: 'Not found' } });
    record!.refuse({ status: 404, body: { error: 'Not found' }, id: BONGANI });
    await repliedButton(page).click();
    await expect(main(page).getByText(RW.notFound, { exact: true })).toBeVisible();
    await quiet(page);
    expect(record!.reads(BONGANI).length - reads, 'the record was read once more').toBe(1);
    await expect(message(page), 'no "Your change could not be saved"').toHaveCount(0);
    await expect(personHeader(page), 'not the record').toHaveCount(0);
    expect(await lineCount(page), 'not the line').toBe(0);
    await expect(repliedButton(page)).toHaveCount(0);
    const html = await main(page).evaluate((el) => el.outerHTML);
    for (const n of ['Bongani', 'Mthembu', '24 Nov 2026']) expect(html, `${n} is nowhere in the page's main area`).not.toContain(n);
  });
});

// ================================================================ AC-6 Company walk (R-6, safety)
test.describe('AC-6 Company walk', () => {
  test.beforeEach(noBackendOnly);

  test('AC-6 (a) No company id anywhere: every request of a session that opens records and presses, with a success and each kind of failure, sends only the token', async ({ page, signIn, cognito, modules, hire, record, replied }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, replied };
    await asRecruiter(fx);
    await openWithLine(fx);
    await repliedButton(page).click();
    await expect(statusRegion(page)).toHaveText('Last heard from 26 Nov 2026');
    replied!.refuse({ status: 500 });
    await repliedButton(page).click();
    await expect(message(page)).toHaveCount(1);
    await openWithLine(fx, 'cand-amahle');
    await repliedButton(page).click();
    await expect.poll(() => replied!.of('cand-amahle').length).toBe(1);
    const all = [...replied!.requests, ...record!.requests, ...hire!.recruitmentCalls];
    expect(replied!.requests.length).toBe(3);
    for (const c of all) expect(companyIdIn(c), `${c.method} ${c.path}`).toEqual([]);
    for (const c of all) for (const id of Object.values(COMPANY_ID)) expect(c.raw, `${c.method} ${c.path}`).not.toContain(id);
    for (const c of replied!.requests) expect(c.query, 'the press sends no query').toEqual({});
  });

  test('AC-6 (b) A signs out with the app\'s Sign out while A\'s press answer is held, B\'s Recruiter signs in on the page the app left (no goto, no reload) and opens B\'s record: nothing of A at any moment; A\'s answer released after B\'s page is up changes nothing on it', async ({ page, signIn, cognito, modules, hire, record, replied }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, replied };
    // A's date, the date A's late answer carries, and B's own: three days that must stay apart.
    replied!.answer = { at: '2026-09-09T07:00:00.000Z', source: 'HR_RECORDED' }; // 9 Sep 2026, on no page of B's
    replied!.setHeard('cand-b1', '2026-10-02T09:00:00.000Z'); // 2 Oct 2026, B's own
    const aWords = ['Bongani', 'Mthembu', 'bongani.mthembu@example.org', 'Fleet controller', '24 Nov 2026', '9 Sep 2026'];
    await asRecruiter(fx);
    await openWithLine(fx);
    replied!.refuse({ hold: true, id: BONGANI });
    await repliedButton(page).click();
    await expect.poll(() => replied!.heldCount).toBe(1);
    await avatarButton(page).click();
    await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in/);
    // From here on, any trace of A in the page or the tab title is written down the moment it appears.
    await page.evaluate((words) => {
      const seen: string[] = [];
      (window as unknown as { __seenA: string[] }).__seenA = seen;
      const check = () => {
        const all = `${document.documentElement.outerHTML} ${document.title}`;
        for (const w of words) if (all.includes(w)) seen.push(`${w} at ${location.pathname}`);
      };
      new MutationObserver(check).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
      check();
    }, aWords);
    const seenA = () => page.evaluate(() => (window as unknown as { __seenA?: string[] }).__seenA ?? ['the watcher is gone: the page was loaded again']);
    modules!.answers.B = ['onboarding', 'recruitment'];
    const who = WHO.recruiterB;
    if (cognito!.subOf(who.email) === undefined) cognito!.addAccount(who);
    modules!.assign(who.email, who.company);
    hire!.assign(who);
    await signIn.signInAs(who);
    await expect(page).toHaveURL(who.lands!);
    record!.refuse({ hold: true, id: 'cand-b1' });
    await openNav(page);
    await page.locator('pp-side-navigation a.pp-side-navigation__item[href="/hire/candidates"]').filter({ visible: true }).first().click();
    await expect(page).toHaveURL(/\/hire\/candidates$/);
    await main(page).getByRole('button', { name: 'Open Hlengiwe Sibiya', exact: true }).or(main(page).getByRole('link', { name: 'Open Hlengiwe Sibiya', exact: true })).click();
    await expect.poll(() => record!.heldCount).toBe(1);
    await page.waitForTimeout(500);
    expect(await seenA(), 'nothing of A while B\'s record is on its way (A\'s press is still held)').toEqual([]);
    expect(await page.title()).toMatch(RW.titleLoading);
    await expect(personHeader(page)).toHaveCount(0);
    expect(replied!.heldCount, 'A\'s press is still on its way').toBe(1);
    record!.release();
    await expect.poll(async () => (await personHeader(page).count()) && (await readHeader(page)).name).toBe('Hlengiwe Sibiya');
    await expect(statusRegion(page), 'B\'s own line').toHaveText('Last heard from 2 Oct 2026');
    await expect(repliedButton(page)).toBeEnabled();
    expect(await seenA(), 'nothing of A on B\'s record').toEqual([]);
    // A's answer arrives now, after B's page is up.
    replied!.release();
    await expect.poll(() => replied!.of(BONGANI).at(-1)?.status, { message: 'A\'s held press was answered' }).toBe(200);
    await page.waitForTimeout(700);
    await expect(statusRegion(page), 'B\'s line is untouched by A\'s answer').toHaveText('Last heard from 2 Oct 2026');
    expect(await lineCount(page)).toBe(1);
    expect(await page.content(), 'the day of A\'s answer is nowhere on B\'s page').not.toContain('9 Sep 2026');
    expect(await seenA(), 'nothing of A at any moment').toEqual([]);
    await expect(message(page), 'no message on B\'s page').toHaveCount(0);
    expect(await busy(page), 'B\'s button is not working or disabled').toEqual({ busy: null, disabledLook: null, disabledAttr: false });
    expect(await page.title()).toMatch(titleOf('Hlengiwe Sibiya'));
    expect(replied!.of('cand-b1').length, 'nothing was sent for B\'s candidate').toBe(0);
  });

  test('AC-6 (c) The address moves inside the app (pushState and popstate, no reload) to another candidate while A\'s press answer is held: the other candidate\'s line keeps its own date, no message shows and its button is enabled', async ({ page, signIn, cognito, modules, hire, record, replied }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, replied };
    replied!.answer = { at: '2026-11-26T09:30:00.000Z', source: 'HR_RECORDED' }; // 26 Nov: on no page of C's
    replied!.setHeard('cand-tendai', '2026-11-12T08:00:00.000Z'); // 12 Nov 2026, C's own
    await asRecruiter(fx);
    await openWithLine(fx);
    await page.evaluate(() => { (window as unknown as { __kept: number }).__kept = 1; });
    replied!.refuse({ hold: true, id: BONGANI });
    await repliedButton(page).click();
    await expect.poll(() => replied!.heldCount).toBe(1);
    await page.evaluate((id) => { history.pushState({}, '', `/hire/candidates/${id}`); dispatchEvent(new PopStateEvent('popstate', { state: {} })); }, 'cand-tendai');
    await expect.poll(async () => (await personHeader(page).count()) && (await readHeader(page)).name).toBe('Tendai Ncube');
    await expect(statusRegion(page), 'C\'s own date').toHaveText('Last heard from 12 Nov 2026');
    expect(await page.evaluate(() => (window as unknown as { __kept?: number }).__kept), 'the page was not reloaded').toBe(1);
    expect(await busy(page), 'C\'s button is enabled while A\'s press is still out').toEqual({ busy: null, disabledLook: null, disabledAttr: false });
    replied!.release();
    await expect.poll(() => replied!.of(BONGANI).at(-1)?.status).toBe(200);
    await page.waitForTimeout(700);
    await expect(statusRegion(page), 'C\'s line is untouched by A\'s answer').toHaveText('Last heard from 12 Nov 2026');
    await expect(message(page), 'no message').toHaveCount(0);
    await expect(repliedButton(page)).toBeEnabled();
    expect(await busy(page)).toEqual({ busy: null, disabledLook: null, disabledAttr: false });
    expect(await page.content(), 'the day of A\'s answer is nowhere on C\'s page').not.toContain('26 Nov 2026');
    expect(replied!.of('cand-tendai').length, 'nothing was sent for C').toBe(0);
    // And C's own button still works, with C's own answer.
    replied!.answer = { at: LATER, source: 'HR_RECORDED' };
    await repliedButton(page).click();
    await expect(statusRegion(page)).toHaveText('Last heard from 27 Nov 2026');
    expect(replied!.of('cand-tendai').length).toBe(1);
  });

  test('AC-6 (c2) A\'s press answer arriving while C\'s own press is out: C stays working (busy, aria-disabled) and a second press on C sends nothing more; C\'s own answer then shows with no message', async ({ page, signIn, cognito, modules, hire, record, replied }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, replied };
    replied!.answer = { at: '2026-11-26T09:30:00.000Z', source: 'HR_RECORDED' };
    replied!.setHeard('cand-tendai', '2026-11-12T08:00:00.000Z');
    await asRecruiter(fx);
    await openWithLine(fx);
    replied!.refuse({ hold: true, id: BONGANI });
    await repliedButton(page).click();
    await expect.poll(() => replied!.heldCount).toBe(1);
    await page.evaluate((id) => { history.pushState({}, '', `/hire/candidates/${id}`); dispatchEvent(new PopStateEvent('popstate', { state: {} })); }, 'cand-tendai');
    await expect(statusRegion(page), 'C\'s own date').toHaveText('Last heard from 12 Nov 2026');
    replied!.refuse({ hold: true, id: 'cand-tendai' });
    await repliedButton(page).click();
    await expect.poll(() => replied!.heldCount).toBe(2);
    replied!.releaseFor(BONGANI);
    await expect.poll(() => replied!.of(BONGANI).at(-1)?.status).toBe(200);
    await page.waitForTimeout(700);
    const b = await busy(page);
    expect(b.busy, 'C is still working after A\'s late answer').toBe('true');
    await repliedButton(page).dispatchEvent('click');
    await page.waitForTimeout(400);
    expect(replied!.of('cand-tendai').length, 'a second press on C sent nothing more').toBe(1);
    expect(await page.content(), 'A\'s day is nowhere on C\'s page').not.toContain('26 Nov 2026');
    replied!.answer = { at: LATER, source: 'HR_RECORDED' };
    replied!.release();
    await expect(statusRegion(page), 'C\'s own answer').toHaveText('Last heard from 27 Nov 2026');
    await expect(message(page)).toHaveCount(0);
    await expect(repliedButton(page)).toBeEnabled();
  });

  test('AC-6 (d) A Recruiter of company B (Recruitment on) typing A\'s candidate id sees only "This candidate could not be found.": no line, no button, nothing of A', async ({ page, signIn, cognito, modules, hire, record, replied }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, replied };
    replied!.setHeard(BONGANI, AT);
    modules!.answers.B = ['onboarding', 'recruitment'];
    await asRecruiter(fx, WHO.recruiterB);
    await openRecord(page, BONGANI);
    await expect(main(page).getByText(RW.notFound, { exact: true })).toBeVisible();
    await quiet(page);
    await expect(personHeader(page)).toHaveCount(0);
    expect(await lineCount(page), 'no line').toBe(0);
    await expect(repliedButton(page), 'no button').toHaveCount(0);
    const html = await page.content();
    for (const n of ['Bongani', 'Mthembu', '24 Nov 2026', 'Fleet controller']) expect(html, n).not.toContain(n);
    const last = record!.reads(BONGANI).at(-1)!;
    expect([last.email, last.status]).toEqual([WHO.recruiterB.email, 404]);
    expect(replied!.requests.length, 'nothing to press, nothing sent').toBe(0);
  });
});

// ================================================================ AC-7 No role guesses (R-1.1, D-RUI-07.5)
test.describe('AC-7 No role guesses', () => {
  const PAGE_FILE = join(__dirname, '..', '..', 'src', 'app', 'features', 'recruitment', 'candidate-record.page.ts');
  const ANCHORS = ['Last heard from', 'Candidate replied'];
  /** What the row's code must not name (case counts: HIRING_MANAGER is not the word "manager"). */
  const ROLE_WORDS: Array<[string, RegExp]> = [
    ['hr_staff', /hr_staff/], ['manager', /(^|[^A-Za-z])manager([^A-Za-z]|$)/], ['panel', /(^|[^A-Za-z])panel([^A-Za-z]|$)/], ['perm-', /perm-/],
    ['isRecruiter', /isRecruiter/], ['groups', /(^|[^A-Za-z])groups([^A-Za-z]|$)/], ['roles', /(^|[^A-Za-z])roles([^A-Za-z]|$)/],
  ];
  /** Every `@if (...) { ... }` block of the file, by brace matching (the template's own). */
  function ifBlocks(src: string): Array<{ start: number; end: number }> {
    const out: Array<{ start: number; end: number }> = [];
    const re = /@if\s*\(/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      let i = m.index + m[0].length, depth = 1;
      while (i < src.length && depth > 0) { const ch = src[i++]; if (ch === '(') depth++; else if (ch === ')') depth--; }
      while (i < src.length && /\s/.test(src[i]!)) i++;
      if (src[i] !== '{') continue;
      let braces = 0;
      let j = i;
      for (; j < src.length; j++) { if (src[j] === '{') braces++; else if (src[j] === '}') { braces--; if (braces === 0) break; } }
      out.push({ start: m.index, end: j + 1 });
    }
    return out;
  }
  const stripComments = (s: string) => s.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
  /** The row's template block: the largest `@if` around either phrase that holds nothing else of the page. */
  function rowBlocks(src: string): string[] {
    const blocks = ifBlocks(src);
    const chosen = new Map<number, string>();
    for (const phrase of ANCHORS) {
      let at = src.indexOf(phrase);
      while (at >= 0) {
        const around = blocks.filter((b) => b.start <= at && at < b.end).map((b) => ({ ...b, text: src.slice(b.start, b.end) }))
          .filter((b) => !/Next step|Candidate details|pp-person-header|pp-progress-tracker/.test(b.text));
        const best = around.sort((x, y) => y.end - y.start - (x.end - x.start))[0];
        if (best) chosen.set(best.start, best.text);
        at = src.indexOf(phrase, at + 1);
      }
    }
    return [...chosen.values()];
  }
  /** The class members whose text holds `last_heard_from`, `/replied` or the line's words: from a 2-space-indented declaration to the next. */
  function members(src: string): string[] {
    const lines = src.split('\n');
    const isStart = (l: string) => /^ {2}(?:@|[A-Za-z_$]|\/\*\*|\/\/)/.test(l);
    const out = new Set<string>();
    lines.forEach((l, i) => {
      if (!/last_heard_from|\/replied|Last heard from/.test(l)) return;
      let a = i;
      while (a > 0 && !/^ {2}(?:@|[A-Za-z_$])/.test(lines[a]!)) a--;
      let z = i + 1;
      while (z < lines.length && !isStart(lines[z]!) && !/^\S/.test(lines[z]!)) z++;
      out.add(lines.slice(a, z).join('\n'));
    });
    return [...out];
  }

  test('AC-7 The row\'s code (the template block that holds "Last heard from" and "Candidate replied", and the class members that read last_heard_from or call /replied) names no role: none of hr_staff, manager, panel, perm-, isRecruiter, groups, roles', async () => {
    once();
    const src = readFileSync(PAGE_FILE, 'utf8');
    const blocks = rowBlocks(src);
    expect(blocks.length, 'a template block holds the row (red until the page draws it)').toBeGreaterThan(0);
    const whole = blocks.join('\n');
    expect(whole, 'the row\'s block holds the button words').toContain('Candidate replied');
    const parts = members(src);
    expect([whole, ...parts].join('\n'), 'the line\'s words are in the template block or in a member it reads').toContain('Last heard from');
    expect(parts.some((p) => p.includes('/replied')), 'a class member sends the request to /replied').toBe(true);
    expect(parts.some((p) => p.includes('last_heard_from')), 'a part of the page reads last_heard_from').toBe(true);
    // API paths such as '/v1/roles/options' are strings the page sends, not role guesses.
    const code = stripComments([...blocks, ...parts].join('\n')).replace(/(['"`])\/v1\/[^'"`]*\1/g, "''");
    for (const [label, re] of ROLE_WORDS) expect.soft(re.test(code), `the row's code does not name "${label}" (visibility is the field plus the stage, never a role)`).toBe(false);
  });
});

// ================================================================ AC-8 Phone (R-5)
test.describe('AC-8 Phone', () => {
  test.beforeEach(noBackendOnly);

  /** Each part, scrolled to: a size, inside the screen sideways, not under the top bar, not covered; nothing scrolls sideways. One line per problem. */
  async function problems(page: Page): Promise<string[]> {
    return page.evaluate(async () => {
      const out: string[] = [];
      const width = document.documentElement.clientWidth;
      const bar = document.querySelector('pp-top-navigation')?.getBoundingClientRect();
      const byText = (sel: string, re: RegExp) => [...document.querySelectorAll<HTMLElement>(sel)].find((e) => re.test((e.textContent ?? '').replace(/\s+/g, ' ').trim()) && e.getClientRects().length > 0);
      const parts: Array<[string, HTMLElement | undefined]> = [
        ['the line', byText('main [role="status"]', /^Last heard from /)], ['the button', byText('main button', /^Candidate replied$/)],
        ['Move', byText('main .pp-person-header button', /^Move$/)], ['Not hired', byText('main .pp-person-header button', /^Not hired$/)],
        ['the path', document.querySelector<HTMLElement>('main .pp-progress-tracker__step') ?? undefined],
      ];
      const rects: Record<string, DOMRect> = {};
      for (const [label, el] of parts) {
        if (!el) { out.push(`${label} missing`); continue; }
        el.scrollIntoView({ block: 'center', inline: 'nearest' });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const r = el.getBoundingClientRect();
        rects[label] = r;
        if (r.width <= 0 || r.height <= 0) out.push(`${label} has no size`);
        if (r.left < -1 || r.right > width + 1) out.push(`${label} is cut off sideways (${Math.round(r.left)} to ${Math.round(r.right)})`);
        if (bar && r.top < bar.bottom - 1 && r.bottom > 0) out.push(`${label} is under the top bar`);
        if (el.tagName === 'BUTTON') {
          const x = Math.min(Math.max(r.left + r.width / 2, 1), width - 1), y = Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 1);
          const hit = document.elementFromPoint(x, y);
          if (hit && !el.contains(hit) && !hit.contains(el)) out.push(`${label} is covered by ${hit.tagName.toLowerCase()}`);
        }
      }
      window.scrollTo(0, 0);
      if (document.documentElement.scrollWidth > width + 1) out.push(`the page scrolls sideways (${document.documentElement.scrollWidth} wide)`);
      return out;
    });
  }

  test('AC-8 At 390 the line and the button are visible, inside the screen, not under the top bar, the button at least 48 px high, no sideways scroll, and Move, Not hired and the path are still on screen', async ({ page, signIn, cognito, modules, hire, record, replied }) => {
    test.skip(!phone(), 'Phone only: the criterion is the 390 wide screen.');
    const fx: Fx = { page, signIn, cognito, modules, hire, record, replied };
    await asRecruiter(fx);
    await openWithLine(fx);
    expect(await problems(page)).toEqual([]);
    const box = await repliedButton(page).boundingBox();
    expect(box!.height, 'the button is at least 48 px high').toBeGreaterThanOrEqual(47.5);
    const line = await statusRegion(page).boundingBox();
    const overlap = !(line!.x + line!.width <= box!.x + 1 || box!.x + box!.width <= line!.x + 1 || line!.y + line!.height <= box!.y + 1 || box!.y + box!.height <= line!.y + 1);
    expect(overlap, 'the line and the button do not overlap (the row wraps rather than clipping)').toBe(false);
  });

  test('AC-8 At 1280 the row is one line high (the line and the button side by side) and Move, Not hired and the path are visible', async ({ page, signIn, cognito, modules, hire, record, replied }) => {
    test.skip(phone(), 'Desktop only.');
    const fx: Fx = { page, signIn, cognito, modules, hire, record, replied };
    await asRecruiter(fx);
    await openWithLine(fx);
    const line = (await statusRegion(page).boundingBox())!;
    const btn = (await repliedButton(page).boundingBox())!;
    expect(Math.abs(line.y + line.height / 2 - (btn.y + btn.height / 2)), 'the line and the button sit on one line').toBeLessThanOrEqual(6);
    expect(Math.max(line.y + line.height, btn.y + btn.height) - Math.min(line.y, btn.y), 'the row is one line high').toBeLessThan(btn.height + 12);
    expect(btn.x, 'the line is on the left of the button').toBeGreaterThan(line.x);
    for (const name of [RW.move, RW.notHired]) await expect(main(page).getByRole('button', { name, exact: true })).toBeVisible();
    await expect(main(page).locator('ol.pp-progress-tracker').first()).toBeVisible();
  });
});

// ================================================================ AC-9 Kit and words (R-3, D-RUI-07.2)
test.describe('AC-9 Kit and words', () => {
  const DS = join(__dirname, '..', '..', 'src', 'styles', 'design-system');

  test('AC-9 The app stays synced at 3cab6e2: sync.json, every synced file as it was, and no other file in the design system folder', async () => {
    once();
    const sync = JSON.parse(readFileSync(join(DS, 'sync.json'), 'utf8')) as { ref: string; files: Record<string, string> };
    expect(sync.ref.startsWith('3cab6e2'), 'a design system change needs a card of its own and a child lock').toBe(true);
    for (const [file, hash] of Object.entries(sync.files)) expect.soft(createHash('sha256').update(readFileSync(join(DS, file))).digest('hex'), `${file} is as synced`).toBe(hash);
    const all: string[] = [];
    const walk = (dir: string) => { for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) walk(p); else all.push(relative(DS, p).split('\\').join('/')); } };
    walk(DS);
    expect(all.filter((f) => f !== 'sync.json' && !(f in sync.files)), 'no new design system file').toEqual([]);
  });

  test('AC-9 The row: a single row at the top of the Overview\'s left stack (above the Next step card), the line then the button; pp-* classes only and no style attribute inside it', async ({ page, signIn, cognito, modules, hire, record, replied }) => {
    noBackendOnly();
    const fx: Fx = { page, signIn, cognito, modules, hire, record, replied };
    await asRecruiter(fx);
    await openWithLine(fx);
    await expect(nextStepCard(page)).toBeVisible();
    const row = await page.evaluate(() => {
      const region = [...document.querySelectorAll<HTMLElement>('main [role="status"]')].find((e) => /^\s*Last heard from /.test(e.textContent ?? ''));
      const btn = [...document.querySelectorAll<HTMLElement>('main button')].find((b) => (b.textContent ?? '').trim() === 'Candidate replied');
      if (!region || !btn) return null;
      let el: HTMLElement | null = region;
      while (el && !el.contains(btn)) el = el.parentElement;
      if (!el || el === region) return null;
      const all = [el, ...el.querySelectorAll<HTMLElement>('*')];
      const card = [...document.querySelectorAll<HTMLElement>('main .pp-card')].find((c) => (c.querySelector('.pp-card__title')?.textContent ?? '').trim() === 'Next step');
      const stack = el.parentElement;
      return {
        tag: el.tagName, classes: [...el.classList],
        notPp: [...new Set(all.flatMap((e) => [...e.classList]).filter((c) => !/^(pp-|ng-)/.test(c)))],
        styled: all.filter((e) => e.hasAttribute('style')).map((e) => e.tagName.toLowerCase()),
        lineFirst: !!(region.compareDocumentPosition(btn) & Node.DOCUMENT_POSITION_FOLLOWING),
        firstInStack: stack?.firstElementChild === el,
        sameStackAsCards: !!card && card.parentElement === stack,
        aboveNextStep: !!card && el.getBoundingClientRect().bottom <= card.getBoundingClientRect().top + 1,
        inHeader: !!el.closest('.pp-person-header'),
      };
    });
    expect(row, 'the line and the button sit in one row').not.toBeNull();
    expect(row!.classes.includes('pp-inline'), `the row is a pp-inline (classes: ${row!.classes.join(' ')})`).toBe(true);
    expect(row!.notPp, 'only design system classes in the row').toEqual([]);
    expect(row!.styled, 'no style attribute in the row').toEqual([]);
    expect(row!.lineFirst, 'the line comes before the button').toBe(true);
    expect(row!.firstInStack, 'the row is the first thing of the left stack').toBe(true);
    expect(row!.sameStackAsCards, 'the row is in the same stack as the Next step card').toBe(true);
    expect(row!.aboveNextStep, 'the row is above the Next step card').toBe(true);
    expect(row!.inHeader, 'not in the header').toBe(false);
  });

  test('AC-9 The only new visible words are "Last heard from {date}" and "Candidate replied"; none of Masked, Rejected, sentiment, Last contact; the same words with the line on every stage', async ({ page, signIn, cognito, modules, hire, record, replied }) => {
    noBackendOnly();
    const fx: Fx = { page, signIn, cognito, modules, hire, record, replied };
    addCand(hire!, { id: 'cand-hired-7', name: 'Sibusiso Khoza', stage: 'HIRED', stage_entered_at: iso(hire!.world.now - 3 * 86_400_000) });
    await asRecruiter(fx);
    const lines = async () => (await bodyText(page)).split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
    for (const id of [BONGANI, 'cand-amahle', 'cand-kagiso', 'cand-hired-7', 'cand-nomvula']) {
      replied!.setHeard(id, null);
      await openRecord(page, id);
      await quiet(page);
      const plain = await lines();
      replied!.setHeard(id, AT);
      await openRecord(page, id);
      await expect(statusRegion(page)).toHaveText('Last heard from 24 Nov 2026');
      await quiet(page);
      const withLine = await lines();
      expect(withLine.filter((l) => l !== 'Last heard from 24 Nov 2026' && l !== 'Candidate replied'), `${id}: nothing else is new`).toEqual(plain);
      expect(withLine.join('\n')).not.toMatch(BANNED_7);
    }
  });
});

// ================================================================ AC-10 the seed (text check, no-backend run)
test.describe('AC-10 The seed', () => {
  test('AC-10 seed-dev.py puts one Interview candidate per width back every run under the ids in support/rec-ui-07/dev-ids.json: company A, last heard from 3 days before (not 8), source APPLIED in the real routes\' field names, every old row of the candidate removed first, seed-tagged, and called by the script (text check)', async () => {
    once();
    const REPO = join(__dirname, '..', '..', '..');
    const py = readFileSync(join(REPO, 'scripts', 'ci', 'seed-dev.py'), 'utf8');
    const ids = JSON.parse(readFileSync(join(__dirname, 'support', 'rec-ui-07', 'dev-ids.json'), 'utf8')) as Record<string, { candidate: string; firstName: string; lastName: string }>;
    const widths = ['desktop-1280', 'phone-390'];
    for (const w of widths) expect.soft(ids[w]?.candidate, `${w} has a candidate id`).toMatch(/^CAND-[A-Z0-9]+$/);
    expect(new Set(widths.map((w) => ids[w]!.candidate)).size, 'one candidate per width').toBe(2);
    expect(new Set(widths.map((w) => `${ids[w]!.firstName} ${ids[w]!.lastName}`)).size, 'one name per width, so Candidates finds each').toBe(2);
    const start = py.indexOf('def seed_rec_ui_07(');
    expect(start, 'seed-dev.py has seed_rec_ui_07').toBeGreaterThan(-1);
    const rest = py.slice(start + 10);
    const end = rest.search(/\ndef \w+\(/);
    const body = py.slice(start, end < 0 ? undefined : start + 10 + end);
    expect.soft(/rec-ui-07['"]\s*\/\s*['"]dev-ids\.json/.test(body.replace(/\s+/g, ' ')), 'reads support/rec-ui-07/dev-ids.json').toBe(true);
    expect.soft(/"currentStage":\s*\{"S":\s*"INTERVIEW"\}/.test(body), 'Interview stage').toBe(true);
    expect.soft(/"last_heard_from_at":\s*\{"S":\s*iso\(now_s\s*-\s*3\s*\*\s*86400\)\}/.test(body), 'last heard from 3 days before the run (under the 5-day quiet limit)').toBe(true);
    expect.soft(/"last_heard_from_source":\s*\{"S":\s*"APPLIED"\}/.test(body), 'source APPLIED').toBe(true);
    expect.soft(/"tenant_id":\s*\{"S":\s*tenant_id\}/.test(body), 'company A (the founding tenant passed in)').toBe(true);
    expect.soft(/paginate\(TableName=STATE_TABLE[\s\S]*?for item in [^\n]*:\s*ddb\.delete_item\(TableName=STATE_TABLE,\s*Key=\{"PK":\s*item\["PK"\],\s*"SK":\s*item\["SK"\]\}\)/.test(body), 'every old row of the candidate is deleted first (each queried row is deleted in the loop)').toBe(true);
    expect.soft(/"seed":\s*\{"S":\s*SEED_TAG\}/.test(body), 'seed-tagged').toBe(true);
    expect.soft(/put_item/.test(body), 'written with put_item on every run').toBe(true);
    expect.soft(/seed_rec_ui_07\(ddb,\s*tid\)/.test(py), 'the script calls it with company A\'s tenant').toBe(true);
    expect.soft(/80\s*\*\s*86400|8\s*\*\s*86400/.test(body), 'not 8 days').toBe(false);
  });
});

// ================================================================ AC-10 pepla-dev (judged after merge)
test.describe('AC-10 pepla-dev', () => {
  test.skip(!ON_DEV, 'AC-10 runs on pepla-dev only.');
  // Seeded by scripts/ci/seed-dev.py seed_rec_ui_07: one Interview candidate per width in company A (the dev step runs every @pepla-dev
  // test once per width and seeds once), last heard from 3 days before the run (under the 5-day default, so the hourly job raises no flag).
  // The press writes, so each width has its own candidate and the seed puts it back to 3 days on every run (S-7).
  type Seeded = { candidate: string; firstName: string; lastName: string };
  const ALL = JSON.parse(readFileSync(join(__dirname, 'support', 'rec-ui-07', 'dev-ids.json'), 'utf8')) as Record<string, unknown>;
  const mine = (): Seeded => { const d = ALL[test.info().project.name] as Seeded | undefined; if (!d || typeof d !== 'object') throw new Error(`dev-ids.json has no entry for ${test.info().project.name}`); return d; };
  const SEARCH = 'input[type="search"][placeholder="Search by name, email or role"]';

  test('AC-10 @pepla-dev The company A HR login opens its seeded Interview candidate from Candidates: the line reads the 3rd or 4th day before today; "Candidate replied" is pressed once (a real preflight, answered 200, no Idempotency-Key); the line reads today (Johannesburg); after a reload it still reads today', async ({ page, signIn, hr }) => {
    const s = mine();
    const name = `${s.firstName} ${s.lastName}`;
    const posts: Array<{ url: string; headers: Record<string, string>; body: string | null; status: number | null }> = [];
    page.on('request', (r) => { if (r.method() === 'POST' && /\/v1\/candidates\/[^/]+\/replied$/.test(new URL(r.url()).pathname)) posts.push({ url: r.url(), headers: r.headers(), body: r.postData(), status: null }); });
    page.on('response', (r) => { const p = posts.find((x) => x.url === r.url() && x.status === null); if (p && r.request().method() === 'POST') p.status = r.status(); });
    await signIn.open();
    await signIn.signInAs(hr);
    await expect(page).toHaveURL('/hr');
    await page.goto('/hire/candidates');
    await page.locator(SEARCH).fill(s.lastName);
    await main(page).getByRole('button', { name: `Open ${name}`, exact: true }).or(main(page).getByRole('link', { name: `Open ${name}`, exact: true })).first().click();
    await expect(page).toHaveURL(new RegExp(`/hire/candidates/${s.candidate}$`));
    await expect.poll(async () => (await personHeader(page).count()) && (await readHeader(page)).name, { timeout: 20_000 }).toBe(name);
    const day = (ms: number) => sast(new Date(ms).toISOString());
    const DAY = 86_400_000;
    await expect(statusRegion(page)).toBeVisible({ timeout: 20_000 });
    const before = (await statusRegion(page).innerText()).trim();
    expect([`Last heard from ${day(Date.now() - 3 * DAY)}`, `Last heard from ${day(Date.now() - 4 * DAY)}`], 'the seeded date is the 3rd or 4th day before today, and not today').toContain(before);
    await repliedButton(page).click();
    const today = [`Last heard from ${day(Date.now())}`];
    await expect.poll(async () => (await statusRegion(page).innerText()).trim(), { timeout: 20_000 }).toBe(today[0]);
    expect(posts.length, 'one press, one request').toBe(1);
    expect(posts[0]!.status, 'the real route answers 200').toBe(200);
    expect(posts[0]!.body, 'no body').toBeNull();
    expect(Object.keys(posts[0]!.headers), 'no Idempotency-Key').not.toContain('idempotency-key');
    await expect(message(page)).toHaveCount(0);
    await page.reload();
    await expect.poll(async () => (await personHeader(page).count()) && (await readHeader(page)).name, { timeout: 20_000 }).toBe(name);
    await expect(statusRegion(page), 'after a reload the line still reads today').toHaveText(today[0]!);
  });

  test('AC-10 @pepla-dev Company B\'s HR login opening that candidate\'s address gets "This candidate could not be found." (or is sent away when B has Recruitment off): no line, no button, no name of A. It fails when E2E_B_HR_* is not set (a skip is not a pass)', async ({ page, signIn }) => {
    const s = mine();
    const email = process.env['E2E_B_HR_EMAIL'], password = process.env['E2E_B_HR_PASSWORD'];
    expect(email && password, 'E2E_B_HR_EMAIL and E2E_B_HR_PASSWORD must be set on the dev run').toBeTruthy();
    const answers: number[] = [];
    page.on('response', (r) => { if (r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith(`/v1/candidates/${s.candidate}`)) answers.push(r.status()); });
    await signIn.open();
    await signIn.signInAs({ email: email!, password: password! });
    await expect(page).toHaveURL('/hr');
    await page.goto(`/hire/candidates/${s.candidate}`);
    await quiet(page);
    const notFound = await main(page).getByText(RW.notFound, { exact: true }).count();
    if (!notFound) await expect(page, 'sent away when Recruitment is off').toHaveURL('/hr');
    expect(answers.filter((x) => x === 200), 'no 200 answer for A\'s candidate').toEqual([]);
    expect(await lineCount(page), 'no line').toBe(0);
    await expect(repliedButton(page)).toHaveCount(0);
    const html = await page.content();
    expect(html).not.toContain(s.lastName);
    expect(html).not.toMatch(/Last heard from/);
  });
});
