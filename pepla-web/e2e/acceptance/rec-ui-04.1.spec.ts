import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { type SignInPage } from './support/fixtures';
import type { CognitoFake } from './support/cognito-fake';
import type { ModulesFake } from './support/mod-02/modules-fake';
import { card, readBoard, showStage } from './support/ang-01/gallery';
import { enter, quiet, type HireFake, type Who } from './support/rec-ui/harness';
import { RW, openRecord, personHeader, readHeader, type RecordFake } from './support/rec-ui-02/record';
import { ON_DEV, chooseOffer, offerPanel, stateCardIn } from './support/rec-ui-02/offer-tab';
import { KIT } from './support/rec-ui-04/kit';
import { NEVER, SALARY, SALARY_TEXT, TELLS_CANDIDATE, cardActions, day, openOffer, type OffersFake } from './support/rec-ui-04/offers-fake';
import {
  AW, MAX_FILE, NOT_BUILT, O, P, SENT, W, acceptWorld, block, blocks, btn, choices, confirmBtn, dateField, dateValue, docx, drawer, employeePath, expect, fileInput, setUntypedFile,
  holdsCompany, isDay, jpeg, main, openDrawer, pdf, pick, readyToConfirm, stateCard, test, textOf, type AcceptFake, type FileIn,
} from './support/rec-ui-04.1/accept';

/**
 * REC-UI-04 step B · Record Accepted, and the candidate moves to Hired (Jira NH-230, epic NH-223, red). Lock acceptance-lock/rec-ui-04.1;
 * the same commit is child lock acceptance-lock/rec-ui-04.5 (rec-ui-04.spec.ts AC-8). Spec: onboarding-cards/specs/REC-UI-04.md (step B,
 * rules 1 to 12, AC-1 to AC-13), checked in NH-230B-spec-check.md and -r2.md. Where the spec is silent, cards/rec-ui-04.1.md says what these
 * tests take (T-230B.1 to T-230B.14).
 *
 * On a Sent offer a Recruiter opens Record answer, picks Accepted, uploads the signed copy, keeps or changes the confirmed start date and
 * presses Confirm acceptance; one save makes the employee and moves the candidate to Hired. The fakes: support/rec-ui-04.1/accept.ts (on
 * the locked record and offers fakes, which do not move). Every test runs at 1280 and 390 unless it says why not. Page time is 19 Nov
 * 2026 10:00 in Johannesburg. Words: approved only (spec "Wording"); no new sentence. AC-13 runs on pepla-dev only, once, at 1280.
 * No test calls Bedrock or any paid AI.
 */

type Fx = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null; record: RecordFake | null; offers: OffersFake | null; accept: AcceptFake | null };
const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
const phone = () => test.info().project.name === 'phone-390';
const salaryIn = (s: string) => [String(SALARY), '650 000', '650,000', '650 000', SALARY_TEXT].some((x) => s.includes(x));
const START_WORDS = day(SENT.start);

async function as(fx: Fx, who: Who = P.recruiter): Promise<void> {
  acceptWorld(fx.hire!, fx.record!);
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, who);
}
/** The dt/dd pairs of the state card, in order. */
async function facts(scope: Locator): Promise<Array<[string, string]>> {
  return scope.locator('dl').first().evaluate((dl) => {
    const out: Array<[string, string]> = [];
    let k: string | null = null;
    for (const el of [...dl.children]) {
      const t = (el.textContent ?? '').replace(/[\s ]+/g, ' ').trim();
      if (el.tagName === 'DT') k = t;
      else if (el.tagName === 'DD' && k !== null) { out.push([k, t]); k = null; }
    }
    return out;
  });
}
const stateWordIn = async (card: Locator) => (await card.locator('.pp-lozenge').first().innerText()).replace(/\s+/g, ' ').trim();
/** How many times this exact text shows as a whole text element in the scope (visible ones). */
const shows = async (scope: Locator, text: string) => scope.getByText(text, { exact: true }).filter({ visible: true }).count();
/** The Accepted parts: none of their words and no upload or date field. */
async function noAcceptedParts(d: Locator, label: string): Promise<void> {
  for (const w of [AW.startDate, AW.signed, AW.upload, AW.listTitle, AW.moves(SENT.name), AW.record, AW.onboarding, AW.confirm]) {
    expect(await shows(d, w), `${label}: "${w}" is not shown`).toBe(0);
  }
  await expect(d.locator('input[type="file"]'), `${label}: no upload`).toHaveCount(0);
  await expect(d.locator('input[type="date"]'), `${label}: no date field`).toHaveCount(0);
}
/** Opens Kagiso's Sent offer page and its Record answer drawer. */
async function sentDrawer(fx: Fx, who: Who = P.recruiter): Promise<Locator> {
  await as(fx, who);
  await openOffer(fx.page, O.sent);
  await quiet(fx.page);
  return openDrawer(fx.page);
}
/** Kagiso's Sent offer, Accepted picked, signed copy uploaded: Confirm acceptance is on. */
async function ready(fx: Fx, file?: FileIn): Promise<Locator> {
  const d = await sentDrawer(fx);
  await readyToConfirm(fx.page, fx.accept!, d, file);
  return d;
}
/** The answer requests the page sent (Accepted ones and the others). */
const anyAnswer = (fx: Fx) => fx.accept!.answers().length + fx.offers!.to('POST', /\/answer$/).length;

// ================================================================ AC-1 Accepted parts (rules 1, 2)
test.describe('AC-1 Accepted parts', () => {
  test.beforeEach(noBackendOnly);

  test('AC-1 The choices are exactly Accepted, Declined, Withdrawn; the drawer opens with none picked, "Record answer" off and none of the Accepted parts', async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
    const d = await sentDrawer(fx);
    expect(await choices(d), 'the three choices, kit order').toEqual([...AW.answers]);
    expect(await d.getByRole('radio').evaluateAll((rs) => rs.filter((r) => (r as HTMLInputElement).checked || r.getAttribute('aria-checked') === 'true').length), 'none picked').toBe(0);
    await expect(btn(d, AW.recordAnswer), '"Record answer" is the footer button').toBeVisible();
    await expect(btn(d, AW.recordAnswer), 'and it is off').toBeDisabled();
    await noAcceptedParts(d, 'on opening');
    await quiet(page);
    expect([...accept!.calls, ...offers!.to('POST', /\/answer$/)], 'opening the drawer sends no answer or upload request').toEqual([]);
  });

  test('AC-1 Picking Accepted shows the rule 2 parts exactly, in order: the date holding the offer\'s start date, "Signed offer" with "Upload the signed copy" (not optional), the three lines with the name filled, Cancel and Confirm acceptance; nothing the step leaves out', async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
    const d = await sentDrawer(fx);
    await pick(d, AW.accepted);
    await expect(dateField(d), 'the confirmed start date field').toBeVisible();
    expect(isDay(await dateValue(d), SENT.start, START_WORDS), `it holds the offer's start date (${await dateValue(d)})`).toBe(true);
    await expect(fileInput(d), 'one file input').toHaveCount(1);
    await expect(d.locator('.pp-file-upload'), 'the design system upload').toHaveCount(1);
    for (const w of [AW.signed, AW.upload, AW.listTitle, AW.moves(SENT.name), AW.record, AW.onboarding]) expect(await shows(d, w), `"${w}" shows once`).toBe(1);
    const text = await textOf(d);
    const order = [AW.recordAnswer, `${SENT.name} · ${SENT.role}`, ...AW.answers, AW.startDate, AW.signed, AW.upload, AW.listTitle, AW.moves(SENT.name), AW.record, AW.onboarding, AW.cancel, AW.confirm];
    let at = -1;
    for (const w of order) {
      const i = text.indexOf(w, at + 1);
      expect(i, `"${w}" comes after the one before it (drawer text: ${text})`).toBeGreaterThan(at);
      at = i;
    }
    for (const re of NOT_BUILT) expect(text, `no ${re} in the drawer`).not.toMatch(re);
    expect(await d.getByRole('radio').count(), 'no other choice (no mood)').toBe(3);
    await expect(btn(d, AW.cancel)).toBeVisible();
    await expect(confirmBtn(d)).toBeVisible();
    await expect(btn(d, AW.recordAnswer), 'the footer button is Confirm acceptance, not Record answer').toHaveCount(0);
  });

  test('AC-1 Picking Declined (or Withdrawn) after Accepted hides every Accepted part and the footer button reads "Record answer" again', async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
    const d = await sentDrawer(fx);
    for (const other of ['Declined', 'Withdrawn']) {
      await pick(d, AW.accepted);
      await expect(confirmBtn(d)).toBeVisible();
      await pick(d, other);
      await noAcceptedParts(d, `after ${other}`);
      await expect(btn(d, AW.recordAnswer), `after ${other}: "Record answer"`).toBeEnabled();
    }
    await quiet(page);
    expect(accept!.calls, 'no upload request').toEqual([]);
  });
});

// ================================================================ AC-2 Confirm off until ready (rule 3)
test.describe('AC-2 Confirm off until ready', () => {
  test.beforeEach(noBackendOnly);

  test('AC-2 Off with no file; off while the link request and the upload run; on once both finished; off with the date cleared, on again with a date; a press while off sends nothing', async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
    const d = await sentDrawer(fx);
    await pick(d, AW.accepted);
    await expect(confirmBtn(d), 'no file yet').toBeDisabled();
    await expect(confirmBtn(d), 'the drawer has finished sliding in').toBeInViewport({ ratio: 1 });
    await confirmBtn(d).click({ force: true });
    accept!.refuse({ what: 'upload', hold: true });
    accept!.refuse({ what: 'put', hold: true });
    await fileInput(d).setInputFiles(pdf());
    await expect.poll(() => accept!.heldCount, { message: 'the link request is running' }).toBe(1);
    await expect(confirmBtn(d), 'off while the link request runs').toBeDisabled();
    accept!.release();
    await expect.poll(() => accept!.heldCount, { message: 'the upload is running' }).toBe(1);
    await expect(confirmBtn(d), 'off while the upload runs').toBeDisabled();
    await expect(confirmBtn(d), 'the drawer has finished sliding in').toBeInViewport({ ratio: 1 });
    await confirmBtn(d).click({ force: true });
    accept!.release();
    await expect(confirmBtn(d), 'on once the upload finished and the date is there').toBeEnabled();
    await dateField(d).fill('');
    await expect(confirmBtn(d), 'off with the date cleared').toBeDisabled();
    await expect(confirmBtn(d), 'the drawer has finished sliding in').toBeInViewport({ ratio: 1 });
    await confirmBtn(d).click({ force: true });
    await dateField(d).fill((await dateField(d).getAttribute('type')) === 'date' ? '2026-12-03' : day('2026-12-03'));
    await expect(confirmBtn(d), 'on again with a date').toBeEnabled();
    await quiet(page);
    expect(anyAnswer(fx), 'no press while off sent an answer').toBe(0);
  });
});

// ================================================================ AC-3 Upload (rule 4)
test.describe('AC-3 Upload', () => {
  test.beforeEach(noBackendOnly);

  for (const [label, file] of [
    ['a Word file (.docx)', docx()],
    ['an 11 MB PDF', pdf('Signed offer.pdf', 11 * 1024 * 1024)],
    ['a PDF one byte over 10 MB', pdf('Signed offer.pdf', MAX_FILE + 1)],
  ] as const) {
    test(`AC-3 ${label} is refused in the page with "${AW.fileRule}" once, makes no request, and Confirm acceptance stays off`, async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
      const d = await sentDrawer(fx);
      await pick(d, AW.accepted);
      await fileInput(d).setInputFiles(file);
      await expect(d.getByText(AW.fileRule, { exact: true })).toBeVisible();
      expect(await shows(main(page), AW.fileRule) + await shows(d, AW.fileRule), 'the line once').toBe(1);
      await quiet(page);
      expect([accept!.calls.length, accept!.puts.length], 'no link request and no upload').toEqual([0, 0]);
      await expect(confirmBtn(d)).toBeDisabled();
    });
  }

  test('AC-3 A good PDF: one signed-upload with its name, type and size; one PUT of the file to exactly the returned address with that type and no sign-in header; its name shows as text; nothing carries a company id', async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
    const file = pdf('Signed offer - Kagiso Molefe.pdf', 5321);
    const d = await ready(fx, file);
    await quiet(page);
    const ups = accept!.uploads();
    expect(ups.length, 'one link request').toBe(1);
    expect(ups[0]!.path).toBe(`/v1/offers/${O.sent}/signed-upload`);
    expect(ups[0]!.body, 'exactly the name, type and size').toEqual({ file_name: file.name, content_type: 'application/pdf', file_size: file.buffer.length });
    expect(holdsCompany(ups[0]!.raw), 'the link request carries no company id').toBe(false);
    expect(accept!.puts.length, 'one upload').toBe(1);
    const put = accept!.puts[0]!;
    expect(put.method).toBe('PUT');
    expect(put.url, 'to exactly the address the server gave').toBe(accept!.lastIssued()!.url);
    expect(put.headers['content-type'], 'with the same content type').toBe('application/pdf');
    expect(put.size, 'the whole file').toBe(file.buffer.length);
    expect(put.headers['authorization'], 'no sign-in header to the storage address').toBeUndefined();
    expect(put.status).toBe(200);
    await expect(d.getByText(file.name, { exact: true }), 'the file\'s own name shows').toBeVisible();
  });

  test('AC-3 A JPEG uploads as image/jpeg, and a PDF whose browser type is empty uploads as application/pdf (T-230B.6)', async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
    const d = await ready(fx, jpeg());
    expect((accept!.uploads()[0]!.body as Record<string, unknown>)['content_type']).toBe('image/jpeg');
    expect(accept!.puts[0]!.headers['content-type']).toBe('image/jpeg');
    const untyped = pdf('Signed offer scan.PDF', 3000, '');
    expect(await setUntypedFile(d, untyped), 'the browser really sees no type').toBe('');
    await expect.poll(() => accept!.puts.filter((p) => p.status === 200).length, { message: 'the second file is uploaded' }).toBe(2);
    expect((accept!.uploads()[1]!.body as Record<string, unknown>)['content_type'], 'type from the .pdf ending').toBe('application/pdf');
    expect(accept!.puts[1]!.headers['content-type']).toBe('application/pdf');
    await expect(confirmBtn(d)).toBeEnabled();
  });

  test('AC-3 A PDF of exactly 10 MB is not refused: one link request with that size (the server\'s limit, 10 x 1024 x 1024 bytes)', async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
    test.setTimeout(120_000);
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
    const d = await sentDrawer(fx);
    await pick(d, AW.accepted);
    await fileInput(d).setInputFiles(pdf('Signed offer.pdf', MAX_FILE));
    await expect.poll(() => accept!.uploads().length).toBe(1);
    expect((accept!.uploads()[0]!.body as Record<string, unknown>)['file_size']).toBe(MAX_FILE);
    expect(await shows(d, AW.fileRule), 'no refusal line').toBe(0);
  });

  test('AC-3 A file name with HTML in it shows as plain text and the HTML never runs', async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
    const name = '<img src=x onerror="window.__nh230=1"><b>bold</b> offer.pdf';
    const d = await ready(fx, pdf(name, 2048));
    await expect(d.getByText(name, { exact: true }), 'the name as text').toBeVisible();
    await expect(d.locator('img[src="x"], b'), 'no element made from the name').toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as Record<string, unknown>)['__nh230'] ?? null)).toBeNull();
    expect((accept!.uploads()[0]!.body as Record<string, unknown>)['file_name'], 'sent as it is').toBe(name);
  });

  for (const [label, what, how] of [
    ['the link request answers 500', 'upload', { status: 500 }],
    ['the link request is dropped', 'upload', { abort: true }],
    ['the upload answers 403', 'put', { status: 403 }],
    ['the upload is dropped', 'put', { abort: true }],
  ] as const) {
    test(`AC-3 When ${label}: "${AW.badCopy}" once and Confirm acceptance stays off; picking the file again starts again and then works`, async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
      const d = await sentDrawer(fx);
      await pick(d, AW.accepted);
      accept!.refuse({ what, ...how });
      await fileInput(d).setInputFiles(pdf());
      await expect(page.getByText(AW.badCopy, { exact: true }).filter({ visible: true }).first()).toBeVisible();
      expect(await shows(page.locator('body'), AW.badCopy), 'the line once').toBe(1);
      await quiet(page);
      await expect(confirmBtn(d), 'off after a failed upload').toBeDisabled();
      if (what === 'upload') expect(accept!.puts.length, 'no upload without a link').toBe(0);
      await expect(confirmBtn(d), 'the drawer has finished sliding in').toBeInViewport({ ratio: 1 });
      await confirmBtn(d).click({ force: true });
      expect(anyAnswer(fx), 'no answer sent').toBe(0);
      await fileInput(d).setInputFiles(pdf('Signed offer again.pdf', 4000));
      await expect(confirmBtn(d), 'the second try finishes').toBeEnabled();
      expect(accept!.uploads().length, 'a new link request').toBe(2);
    });
  }

  test('AC-3 Picking another file replaces the first: a new link request and upload, only the new name shows, and Confirm sends the new key', async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
    const d = await ready(fx, pdf('First copy.pdf', 3000));
    const first = accept!.lastIssued()!.key;
    await fileInput(d).setInputFiles(pdf('Second copy.pdf', 3500));
    await expect.poll(() => accept!.puts.filter((p) => p.status === 200).length).toBe(2);
    const second = accept!.lastIssued()!.key;
    expect(second).not.toBe(first);
    await expect(d.getByText('Second copy.pdf', { exact: true })).toBeVisible();
    await expect(d.getByText('First copy.pdf', { exact: true }), 'the first name is gone').toHaveCount(0);
    await expect(confirmBtn(d)).toBeEnabled();
    await confirmBtn(d).click();
    await expect.poll(() => accept!.answers().length).toBe(1);
    expect((accept!.answers()[0]!.body as Record<string, unknown>)['signed_key'], 'the key of the file that shows').toBe(second);
  });
});

// ================================================================ AC-4 Confirm (rule 5)
test.describe('AC-4 Confirm', () => {
  test.beforeEach(noBackendOnly);

  test('AC-4 Confirm sends one POST answer with exactly answer ACCEPTED, the returned signed_key and the date, an Idempotency-Key, and nothing else; a double press makes one request', async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
    const d = await ready(fx);
    const key = accept!.lastIssued()!.key;
    accept!.refuse({ what: 'answer', hold: true });
    await confirmBtn(d).dblclick();
    await expect.poll(() => accept!.heldCount).toBe(1);
    await expect(confirmBtn(d), 'off while the save runs').toBeDisabled();
    await expect(confirmBtn(d), 'the drawer has finished sliding in').toBeInViewport({ ratio: 1 });
    await confirmBtn(d).click({ force: true });
    accept!.release();
    await expect.poll(async () => stateWordIn(stateCard(page))).toBe(W.states.ACCEPTED);
    await quiet(page);
    const calls = accept!.answers();
    expect(calls.length, 'one request').toBe(1);
    expect(offers!.to('POST', /\/answer$/), 'no other answer').toEqual([]);
    expect(calls[0]!.path).toBe(`/v1/offers/${O.sent}/answer`);
    expect(calls[0]!.body, 'exactly the three fields').toEqual({ answer: 'ACCEPTED', signed_key: key, confirmed_start_date: SENT.start });
    expect(calls[0]!.idempotencyKey, 'an Idempotency-Key').toMatch(/\S{8,}/);
    expect(holdsCompany(calls[0]!.raw.split(key).join('')), 'no company id but inside the server\'s own key').toBe(false);
    expect(salaryIn(calls[0]!.raw), 'no salary').toBe(false);
    expect(calls[0]!.raw, 'no person details').not.toMatch(/Kagiso|Molefe|@example\.org/);
  });

  test('AC-4 A changed date is the one sent; a date in the past is allowed (D-230B.5)', async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
    const d = await ready(fx);
    const type = await dateField(d).getAttribute('type');
    await dateField(d).fill(type === 'date' ? '2026-11-02' : day('2026-11-02'));
    await expect(confirmBtn(d)).toBeEnabled();
    await confirmBtn(d).click();
    await expect.poll(() => accept!.answers().length).toBe(1);
    expect((accept!.answers()[0]!.body as Record<string, unknown>)['confirmed_start_date']).toBe('2026-11-02');
  });
});

// ================================================================ AC-5 Success on the offer page (rules 6, 7, 11)
test.describe('AC-5 Success on the offer page', () => {
  test.beforeEach(noBackendOnly);

  test('AC-5 After Confirm: the drawer closes, "Accepted 19 Nov 2026", exactly one "Employee record created" block after the state card and before Offer details, "Onboarding opened for Kagiso Molefe." and "Open in Onboarding" to the new employee; no "notified", no Record answer or Withdraw offer; no salary; a reload shows the same one block', async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
    const d = await ready(fx);
    await confirmBtn(d).click();
    await expect(drawer(page), 'the drawer closes').toHaveCount(0);
    for (const round of ['after Confirm', 'after a reload']) {
      if (round === 'after a reload') { await page.reload(); await expect(stateCard(page)).toBeVisible(); }
      await expect.poll(async () => stateWordIn(stateCard(page)), { message: round }).toBe(W.states.ACCEPTED);
      expect((await facts(stateCard(page)))[0], `${round}: Accepted and the day`).toEqual(['Accepted', '19 Nov 2026']);
      await expect(block(page), `${round}: exactly one block`).toHaveCount(1);
      const eid = accept!.employees.get(O.sent)!;
      const b = await block(page).evaluate((el) => {
        const t = (n: Element | null) => (n?.textContent ?? '').replace(/[\s ]+/g, ' ').trim();
        return { body: t(el.querySelector('.pp-section-message__body')), links: [...el.querySelectorAll('a')].map((a) => ({ text: t(a), href: a.getAttribute('href') })), tone: el.classList.contains('pp-section-message--success') };
      });
      expect(b, `${round}: the block`).toEqual({ body: AW.blockLine(SENT.name), links: [{ text: AW.open, href: employeePath(eid) }], tone: true });
      const text = await textOf(main(page));
      expect(text, `${round}: no HR line`).not.toMatch(/notified/i);
      expect(await cardActions(page), `${round}: no action left on the card`).toEqual([]);
      await expect(btn(main(page), W.recordAnswer)).toHaveCount(0);
      await expect(btn(main(page), W.withdraw)).toHaveCount(0);
      const order = await main(page).evaluate((m) => {
        const msg = [...m.querySelectorAll('.pp-section-message')].find((x) => /Employee record created/.test(x.textContent ?? ''))!;
        const cardEl = [...m.querySelectorAll('article, .pp-card')].find((x) => x.querySelector('h1,h2,h3,[role="heading"]')?.textContent?.trim() === 'Offer')!;
        const details = [...m.querySelectorAll('*')].find((x) => x.children.length === 0 && x.textContent?.trim() === 'Offer details')!;
        return { afterCard: !!(cardEl.compareDocumentPosition(msg) & Node.DOCUMENT_POSITION_FOLLOWING) && !cardEl.contains(msg), beforeDetails: !!(msg.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING) };
      });
      expect(order, `${round}: after the state card, before Offer details (kit "Candidate: offer, accepted")`).toEqual({ afterCard: true, beforeDetails: true });
      expect(salaryIn(await page.content()), `${round}: the salary is nowhere`).toBe(false);
    }
  });
});

// ================================================================ AC-6 Success in the record's Offer tab (rule 6, D-230B.4)
test.describe('AC-6 Success in the record\'s Offer tab', () => {
  test.beforeEach(noBackendOnly);

  test('AC-6 Accepting in the record\'s Offer tab reads the record again once; the header reads Hired; exactly one block on the page (the record\'s), linking to the new employee', async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
    await as(fx);
    await openRecord(page, SENT.candidate);
    await expect(personHeader(page)).toBeVisible();
    const panel = await chooseOffer(page);
    await quiet(page);
    expect((await readHeader(page)).lozenge?.words, 'Offer before').not.toBe(RW.hired);
    const reads = record!.reads(SENT.candidate).length;
    const d = await openDrawer(page, stateCardIn(panel));
    await readyToConfirm(page, accept!, d);
    await confirmBtn(d).click();
    await expect.poll(async () => (await readHeader(page)).lozenge?.words, { message: 'the header reads Hired' }).toBe(RW.hired);
    await quiet(page);
    expect(record!.reads(SENT.candidate).length, 'the record is read again, once').toBe(reads + 1);
    const now = await offerPanel(page);
    await expect.poll(async () => stateWordIn(stateCardIn(now))).toBe(W.states.ACCEPTED);
    await expect(block(page), 'exactly one block on the whole page').toHaveCount(1);
    await expect(blocks(now), 'and it is in the Offer tab').toHaveCount(1);
    await expect(now.getByRole('link', { name: AW.open, exact: true })).toHaveAttribute('href', employeePath(accept!.employees.get(O.sent)!));
    await expect(blocks(now).locator('.pp-section-message__body')).toHaveText(AW.blockLine(SENT.name));
  });
});

// ================================================================ AC-7 Block rules (rule 7, D-230B.8)
test.describe('AC-7 Block rules', () => {
  test.beforeEach(noBackendOnly);
  const EMP = '5f0c2a1e-7b3d-5e4f-9a8b-0000000000aa';

  test('AC-7 A Recruiter opening an Accepted offer that carries employee_id sees the block with the link', async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
    accept!.giveEmployee(O.accepted, EMP);
    await as(fx);
    await openOffer(page, O.accepted);
    await expect(block(page)).toHaveCount(1);
    await expect(block(page).getByRole('link', { name: AW.open, exact: true })).toHaveAttribute('href', employeePath(EMP));
  });

  test('AC-7 Onboarding off for the company: no block, none of its words, no link to the employee', async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
    accept!.giveEmployee(O.accepted, EMP);
    modules!.answers.A = ['recruitment'];
    await as(fx);
    await openOffer(page, O.accepted);
    await quiet(page);
    expect(await stateWordIn(stateCard(page))).toBe(W.states.ACCEPTED);
    await expect(block(page)).toHaveCount(0);
    expect(await textOf(main(page))).not.toMatch(/Employee record created|Onboarding opened|Open in Onboarding/);
    await expect(page.locator(`a[href*="${EMP}"]`)).toHaveCount(0);
  });

  for (const [label, who] of [['an approver who is not HR', P.approver], ['HR with the approver tick and no Recruitment tick', P.approverHr]] as const) {
    test(`AC-7 ${label} opening the Accepted offer sees the block without the link`, async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
      accept!.giveEmployee(O.accepted, EMP);
      await as(fx, who);
      await openOffer(page, O.accepted);
      await expect(block(page)).toHaveCount(1);
      await expect(block(page).locator('.pp-section-message__body')).toHaveText(AW.blockLine('Pule Maseko'));
      await expect(main(page).getByRole('link', { name: AW.open, exact: true }), 'no link').toHaveCount(0);
      await expect(page.locator(`a[href*="${EMP}"]`)).toHaveCount(0);
      await expect(main(page).getByText(AW.open, { exact: true })).toHaveCount(0);
    });
  }

  test('AC-7 An Accepted offer without employee_id: no block', async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
    await as(fx);
    await openOffer(page, O.accepted);
    await quiet(page);
    expect(await stateWordIn(stateCard(page))).toBe(W.states.ACCEPTED);
    await expect(block(page)).toHaveCount(0);
    expect(await textOf(main(page))).not.toMatch(/Employee record created|Onboarding opened|Open in Onboarding/);
  });
});

// ================================================================ AC-8 Rehire stop (rule 8, D-230B.7)
test.describe('AC-8 Rehire stop', () => {
  test.beforeEach(noBackendOnly);

  test('AC-8 EMAIL_IS_EMPLOYEE: one candidate read; "{email} already belongs to an employee. Check with HR before you record this acceptance." exactly, once, inside the drawer; the offer still Sent; no other change', async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
    accept!.rehire.add(O.sent);
    await as(fx, P.recruiter);
    await openOffer(page, O.sent);
    await quiet(page);
    const reads = record!.reads(SENT.candidate).length;
    const d = await openDrawer(page);
    await readyToConfirm(page, accept!, d);
    await quiet(page);
    expect(record!.reads(SENT.candidate).length, 'no candidate read before Confirm (only the refusal reads it)').toBe(reads);
    await confirmBtn(d).click();
    const line = AW.rehire(SENT.email);
    await expect(d.getByText(line, { exact: true }), 'the line in the drawer').toBeVisible();
    await quiet(page);
    expect(await shows(page.locator('body'), line), 'once').toBe(1);
    await expect(d.locator('.pp-section-message').filter({ hasText: line }), 'in a section message').toHaveCount(1);
    expect(record!.reads(SENT.candidate).length, 'one candidate read').toBe(reads + 1);
    expect(record!.reads().filter((c) => !c.path.endsWith(SENT.candidate)), 'no other candidate read').toEqual([]);
    expect(offers!.offer(O.sent).state, 'still Sent').toBe('SENT');
    expect(await stateWordIn(stateCard(page)), 'the card still reads Sent').toBe(W.states.SENT);
    expect(accept!.answers().length, 'one answer, no retry').toBe(1);
    expect(offers!.requests.filter((c) => c.method !== 'GET').length, 'no other change').toBe(0);
    await expect(block(page)).toHaveCount(0);
  });

  test('AC-8 EMAIL_IS_EMPLOYEE and the candidate read fails: "Your change could not be saved. Try again." and no email line', async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
    accept!.rehire.add(O.sent);
    const d = await ready(fx);
    record!.refuse({ id: SENT.candidate, status: 500 });
    await confirmBtn(d).click();
    await expect(page.getByText(AW.generic, { exact: true }).filter({ visible: true }).first()).toBeVisible();
    await quiet(page);
    expect(await shows(page.locator('body'), AW.generic), 'once').toBe(1);
    expect(await textOf(page.locator('body'))).not.toContain('already belongs to an employee');
    expect(offers!.offer(O.sent).state).toBe('SENT');
  });
});

// ================================================================ AC-9 Refusals (rules 9, 10)
test.describe('AC-9 Refusals', () => {
  test.beforeEach(noBackendOnly);

  const CASES: Array<{ label: string; status: number; body: unknown; line: string; reread: boolean; then?: 'WITHDRAWN' }> = [
    { label: '400 INVALID_SIGNED_KEY', status: 400, body: { error: 'Bad request', code: 'INVALID_SIGNED_KEY' }, line: AW.badCopy, reread: false },
    { label: '400 INVALID_FIELD signed_key', status: 400, body: { error: 'Bad request', code: 'INVALID_FIELD', field: 'signed_key' }, line: AW.badCopy, reread: false },
    { label: '400 INVALID_FIELD confirmed_start_date', status: 400, body: { error: 'Bad request', code: 'INVALID_FIELD', field: 'confirmed_start_date' }, line: AW.generic, reread: false },
    { label: '409 NOT_SENT (withdrawn meanwhile)', status: 409, body: { error: 'Conflict', code: 'NOT_SENT' }, line: AW.changed, reread: true, then: 'WITHDRAWN' },
    { label: '409 STALE', status: 409, body: { error: 'Conflict', code: 'STALE' }, line: AW.changed, reread: true },
    { label: '409 NOT_OPEN', status: 409, body: { error: 'Conflict', code: 'NOT_OPEN' }, line: AW.changed, reread: true },
    { label: '403 (the server refuses a non-HR accept)', status: 403, body: { error: 'Forbidden' }, line: AW.generic, reread: false },
    { label: '404', status: 404, body: { error: 'Not found', code: 'NOT_FOUND' }, line: AW.notFound, reread: false },
    { label: '500', status: 500, body: { error: 'Internal Server Error' }, line: AW.generic, reread: false },
  ];
  for (const c of CASES) {
    test(`AC-9 ${c.label}: "${c.line}" once${c.reread ? '; the offer is read once more and shows its latest state' : ''}; no block`, async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
      const d = await ready(fx);
      const reads = offers!.reads(O.sent).length;
      if (c.then) offers!.offer(O.sent).state = c.then;
      accept!.refuse({ what: 'answer', status: c.status, body: c.body });
      await confirmBtn(d).click();
      await expect(page.getByText(c.line, { exact: true }).filter({ visible: true }).first()).toBeVisible();
      await quiet(page);
      expect(await shows(page.locator('body'), c.line), 'the line once').toBe(1);
      expect(offers!.reads(O.sent).length - reads, c.reread ? 'the offer is read once more' : 'no extra offer read').toBe(c.reread ? 1 : 0);
      if (c.then) expect(await stateWordIn(stateCard(page)), 'the latest state').toBe(W.states[c.then]);
      await expect(block(page)).toHaveCount(0);
      expect(accept!.answers().length, 'no second answer by itself').toBe(1);
    });
  }

  test('AC-9 On a 500 the drawer stays open with Accepted, the date and the chosen file kept; Confirm works again and the second press saves', async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
    const file = pdf('Signed offer kept.pdf', 3100);
    const d = await ready(fx, file);
    const type = await dateField(d).getAttribute('type');
    await dateField(d).fill(type === 'date' ? '2026-12-04' : day('2026-12-04'));
    accept!.refuse({ what: 'answer', status: 500 });
    await confirmBtn(d).click();
    await expect(page.getByText(AW.generic, { exact: true }).filter({ visible: true }).first()).toBeVisible();
    await expect(drawer(page), 'the drawer stays open').toBeVisible();
    expect(await d.getByRole('radio', { name: AW.accepted, exact: true }).isChecked(), 'Accepted still picked').toBe(true);
    expect(isDay(await dateValue(d), '2026-12-04', day('2026-12-04')), 'the date kept').toBe(true);
    await expect(d.getByText(file.name, { exact: true }), 'the file kept').toBeVisible();
    await expect(confirmBtn(d)).toBeEnabled();
    expect(accept!.uploads().length, 'no new upload').toBe(1);
    await confirmBtn(d).click();
    await expect.poll(async () => stateWordIn(stateCard(page))).toBe(W.states.ACCEPTED);
    const last = accept!.answers().at(-1)!;
    expect(last.body, 'the same key and date').toEqual({ answer: 'ACCEPTED', signed_key: accept!.lastIssued()!.key, confirmed_start_date: '2026-12-04' });
    await expect(block(page)).toHaveCount(1);
  });
});

// ================================================================ AC-10 Company B (rule 12)
test.describe('AC-10 Company B', () => {
  test.beforeEach(noBackendOnly);

  test('AC-10 A Recruiter of company B on A\'s offer address: "This offer could not be found.", nothing of A\'s offer, and no upload or answer request', async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
    modules!.answers.B = ['onboarding', 'recruitment'];
    await as(fx, P.recruiterB);
    await openOffer(page, O.sent);
    await expect(main(page).getByText(AW.notFound, { exact: true })).toBeVisible();
    await quiet(page);
    await expect(btn(page, W.recordAnswer)).toHaveCount(0);
    expect(await page.content()).not.toContain(SENT.name);
    expect([accept!.calls.length, accept!.puts.length, offers!.to('POST', /\/answer$/).length], 'no upload or answer request').toEqual([0, 0, 0]);
    for (const c of offers!.requests) expect(c.company, 'every offers call is B\'s own sign-in').toBe('B');
  });
});

// ================================================================ AC-11 Phone (step A D-T-04: full screen means full width)
test.describe('AC-11 Phone', () => {
  test.beforeEach(noBackendOnly);

  test('AC-11 At 390 the Accepted drawer is full width; the date, the upload, the list and both buttons are visible, inside the screen, not covered and not under the top bar; no sideways scroll', async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
    test.skip(!phone(), 'Phone only.');
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
    const d = await ready(fx);
    const vw = await page.evaluate(() => document.documentElement.clientWidth);
    // Wait for the slide-in to finish (kit motion stays): the box settles where the design system puts it, edge to edge (D-T-04.10).
    await expect.poll(async () => { const b = (await d.boundingBox())!; return [Math.round(b.x), Math.round(b.width)]; }, { message: 'the drawer spans the screen' }).toEqual([0, vw]);
    const parts: Array<[string, Locator]> = [
      ['the date field', dateField(d)], ['the upload', d.locator('.pp-file-upload').first()], ['the list title', d.getByText(AW.listTitle, { exact: true })],
      ['the last line of the list', d.getByText(AW.onboarding, { exact: true })], ['Cancel', btn(d, AW.cancel)], ['Confirm acceptance', confirmBtn(d)],
    ];
    const bar = await page.locator('pp-top-navigation').first().boundingBox();
    const problems: string[] = [];
    for (const [label, l] of parts) {
      await l.scrollIntoViewIfNeeded();
      const r = await l.boundingBox();
      if (!r || r.width <= 0 || r.height <= 0) { problems.push(`${label} has no size`); continue; }
      if (r.x < -1 || r.x + r.width > vw + 1) problems.push(`${label} is cut off sideways`);
      const top = await l.evaluate((el) => { const b = el.getBoundingClientRect(); const hit = document.elementFromPoint(b.left + b.width / 2, b.top + Math.min(b.height / 2, 10)); return !!hit && (el === hit || el.contains(hit) || hit.contains(el)); });
      if (!top) problems.push(`${label} is covered by something else (the top bar or another layer)`);
      // Under the top bar shows here too: the point then hits the bar, not the part.
      if (bar && r.y + r.height <= bar.y + bar.height) problems.push(`${label} is above the bottom of the top bar`);
    }
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    if (sw > vw + 1) problems.push(`the page scrolls sideways (${sw} wide)`);
    expect(problems).toEqual([]);
    await confirmBtn(d).tap();
    await expect.poll(() => accept!.answers().length, { message: 'Confirm acceptance works by tap' }).toBe(1);
  });
});

// ================================================================ AC-12 Kit and words (REC-UI-00 rule 5)
test.describe('AC-12 Kit and words', () => {
  test.beforeEach(noBackendOnly);
  const DS = join(__dirname, '..', '..', 'src', 'styles', 'design-system');
  const known = (): Set<string> => new Set(['components.css', 'tokens/base.css'].flatMap((f) => readFileSync(join(DS, f), 'utf8').match(/\.pp-[a-z0-9_-]+/g) ?? []).map((c: string) => c.slice(1)));
  // As rec-ui-04 AC-13: layout helpers and the kit's inline-frame classes; and the parts this step leaves out ("(optional)").
  const SKIP = [/^pp-gap-/, /^pp-inline/, /^pp-stack/, /--inline$/, /^pp-blanket/, /^pp-text(--|$)/, /^pp-field__optional$/];

  test('AC-12 The Accepted drawer matches the kit "Record answer" overlay (with pp-file-upload and pp-text-field), uses design system parts only, and no word in it or on the accepted page is an old word or says the candidate is told', async ({ page, signIn, cognito, modules, hire, record, offers, accept }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, offers, accept };
    const d = await ready(fx);
    const found = await d.evaluate((root) => ({
      classes: [...new Set([root, ...root.querySelectorAll('*')].flatMap((el) => [...el.classList]).filter((c) => c.startsWith('pp-')))],
      other: [...new Set([...root.querySelectorAll('*')].flatMap((e) => [...e.classList]).filter((c) => !/^(pp-|ng-|lucide)/.test(c)))],
      styled: [...root.querySelectorAll('[style]')].filter((e) => !/^(--[\w-]+:[^;]*;?\s*)+$/.test(e.getAttribute('style') ?? '')).map((e) => e.tagName.toLowerCase()),
      tags: [...new Set([...root.querySelectorAll('*')].map((e) => e.tagName.toLowerCase()).filter((t) => t.includes('-') && !t.startsWith('pp-') && !t.startsWith('app-')))],
    }));
    const have = new Set(found.classes);
    const missing = KIT.screens['Record answer'].overlay.filter((c) => !have.has(c) && !SKIP.some((re) => re.test(c)));
    expect(missing, 'every kit part of the Record answer overlay is there').toEqual([]);
    for (const c of ['pp-file-upload', 'pp-text-field', 'pp-card--sunken']) expect(have.has(c), `${c} is used`).toBe(true);
    const ds = known();
    expect(found.classes.filter((c) => !ds.has(c)), 'every pp-* class exists in the design system').toEqual([]);
    expect(found.other, 'no class outside the design system').toEqual([]);
    expect(found.styled, 'no style attribute that sets a look').toEqual([]);
    expect(found.tags, 'no custom element but pp-* and app-*').toEqual([]);
    const drawerText = await textOf(d);
    expect(drawerText).not.toMatch(NEVER);
    expect(drawerText).not.toMatch(TELLS_CANDIDATE);
    await confirmBtn(d).click();
    await expect(block(page)).toHaveCount(1);
    const pageText = await textOf(page.locator('body'));
    expect(pageText).not.toMatch(NEVER);
    expect(pageText).not.toMatch(TELLS_CANDIDATE);
  });
});

// ================================================================ AC-13 pepla-dev (the one dev test)
test.describe('AC-13 pepla-dev', () => {
  type DevIds = { role: string; roleTitle: string; candidate: string; firstName: string; lastName: string; email: string; offer: string; startDate: string; employeeIdNamespace: string };
  const devIds = (): DevIds => JSON.parse(readFileSync(join(__dirname, 'support', 'rec-ui-04.1', 'dev-ids.json'), 'utf8')) as DevIds;
  const REPO = join(__dirname, '..', '..', '..');
  /** RFC 4122 version 5 (SHA-1), worked out here, never with the build's own function. */
  const uuidV5 = (namespace: string, name: string): string => {
    const h = createHash('sha1').update(Buffer.from(namespace.replace(/-/g, ''), 'hex')).update(Buffer.from(name, 'utf8')).digest();
    const b = Buffer.from(h.subarray(0, 16));
    b[6] = (b[6]! & 0x0f) | 0x50;
    b[8] = (b[8]! & 0x3f) | 0x80;
    const x = b.toString('hex');
    return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
  };

  test('AC-13 @pepla-dev HR records Accepted on the seeded offer through the screen (real upload to storage): the tab reads Accepted with one block, the header Hired, the role\'s board shows the person under Hired, Open in Onboarding opens them, A\'s employee list has them once, company B gets nothing', async ({ page, signIn, hr }) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run proves the screen in AC-1 to AC-12.');
    test.skip(test.info().project.name !== 'desktop-1280', 'pepla-dev: once per run, at 1280 (the seed writes one offer; the accept uses it up).');
    test.setTimeout(6 * 60_000);
    const ids = devIds();
    const name = `${ids.firstName} ${ids.lastName}`;
    const env = (k: string) => process.env[k] ?? '';
    const bLogin = { email: env('E2E_HR_B_EMAIL') || env('E2E_B_HR_EMAIL'), password: env('E2E_HR_B_PASSWORD') || env('E2E_B_HR_PASSWORD') };
    expect(bLogin.email && bLogin.password, 'company B\'s HR test login is set (the company half cannot be skipped)').toBeTruthy();
    const { devEnv } = await import('./support/ten-02/dev');
    const { region, clientId, api: empApi } = devEnv();
    const appEnv = readFileSync(join(REPO, 'pepla-web', 'src', 'environments', 'environment.ts'), 'utf8');
    const tfApi = (/talentFlowApiUrl\s*:\s*['"`]([^'"`]+)['"`]/.exec(appEnv)?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
    expect(tfApi, 'talentFlowApiUrl points at pepla-dev').toMatch(/^https:\/\/[^/]+\.execute-api\./);
    const token = async (l: { email: string; password: string }) => {
      const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
        data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: l.email, PASSWORD: l.password } }),
      });
      expect(r.status(), 'signs in at Cognito').toBe(200);
      return ((await r.json()) as { AuthenticationResult: { IdToken: string } }).AuthenticationResult.IdToken;
    };
    const api = (base: string, t: string, method: string, path: string) => page.request.fetch(`${base}${path}`, { method, headers: { Authorization: `Bearer ${t}` } });
    const [tA, tB] = await Promise.all([token(hr), token(bLogin)]);
    const tenant = JSON.parse(Buffer.from(tA.split('.')[1]!, 'base64url').toString('utf8'))['tenant_id'] as string;
    expect(tenant, 'the HR login carries its company').toBeTruthy();
    const eid = uuidV5(ids.employeeIdNamespace, `${tenant}:${ids.offer}`);
    const before = (await (await api(tfApi, tA, 'GET', `/v1/offers/${ids.offer}`)).json()) as { state?: string };
    expect(before.state, 'the seed put the offer back to Sent').toBe('SENT');

    // The screen: the record, its Offer tab, Record answer, Accepted, a real upload through the page, Confirm acceptance.
    const puts: number[] = [];
    const answers: number[] = [];
    page.on('response', (r) => {
      const u = new URL(r.url());
      if (r.request().method() === 'PUT' && /amazonaws\.com$/.test(u.host)) puts.push(r.status());
      if (r.request().method() === 'POST' && u.pathname.endsWith(`/v1/offers/${ids.offer}/answer`)) answers.push(r.status());
    });
    await signIn.open();
    await signIn.signInAs(hr);
    await expect(page).toHaveURL('/hr');
    await page.goto(`/hire/candidates/${ids.candidate}`);
    await expect.poll(async () => (await personHeader(page).count()) && (await readHeader(page)).name, { timeout: 20_000 }).toBe(name);
    let panel = await chooseOffer(page);
    await expect.poll(async () => stateWordIn(stateCardIn(panel)), { timeout: 20_000 }).toBe(W.states.SENT);
    expect(await textOf(panel), 'the seeded offer is approved (no "Waiting for approval")').not.toContain('Waiting for approval');
    const d = await openDrawer(page, stateCardIn(panel));
    await pick(d, AW.accepted);
    expect(isDay(await dateValue(d), ids.startDate, day(ids.startDate)), 'the date holds the offer\'s start date').toBe(true);
    await fileInput(d).setInputFiles(pdf(`Signed offer - ${name}.pdf`, 3072));
    await expect(confirmBtn(d), 'the upload to storage finished').toBeEnabled({ timeout: 30_000 });
    expect(puts, 'one browser upload to storage, accepted').toEqual([200]);
    await confirmBtn(d).click();
    await expect.poll(() => answers, { timeout: 30_000 }).toEqual([200]);
    panel = await offerPanel(page);
    await expect.poll(async () => stateWordIn(stateCardIn(panel)), { timeout: 20_000 }).toBe(W.states.ACCEPTED);
    await expect.poll(async () => (await readHeader(page)).lozenge?.words, { timeout: 20_000 }).toBe(RW.hired);
    await expect(block(page), 'one Hired block').toHaveCount(1);
    await expect(block(page).getByRole('link', { name: AW.open, exact: true })).toHaveAttribute('href', employeePath(eid));

    // The role's board.
    await page.goto(`/hire/pipeline?role=${encodeURIComponent(ids.role)}&view=board`);
    await expect(page.locator('main h1').first()).toHaveText(ids.roleTitle);
    await showStage(main(page), 'Hired');
    await expect(card(main(page), name), 'on the board').toHaveCount(1);
    const board = await readBoard(main(page));
    expect(board.filter((c) => c.cards.includes(name)).map((c) => c.stage), 'under Hired only').toEqual(['Hired']);

    // Open in Onboarding.
    await page.goto(`/hire/candidates/${ids.candidate}`);
    await chooseOffer(page);
    await block(page).getByRole('link', { name: AW.open, exact: true }).click();
    await expect.poll(() => new URL(page.url()).pathname).toBe(employeePath(eid));
    await expect(page).toHaveTitle(new RegExp(ids.lastName));
    await expect(main(page).getByText('This employee could not be found.', { exact: true })).toHaveCount(0);

    // A's list has the person once; B has nothing of it.
    const all = async (t: string) => {
      const out: Array<{ employee_id?: string; email?: string }> = [];
      let lastKey: string | undefined;
      for (let i = 0; i < 50; i++) {
        const r = await api(empApi, t, 'GET', `/v1/employees?limit=200${lastKey ? `&lastKey=${encodeURIComponent(lastKey)}` : ''}`);
        expect(r.status(), 'GET /v1/employees').toBe(200);
        const b = (await r.json()) as { items: Array<{ employee_id?: string; email?: string }>; lastKey?: string };
        out.push(...b.items);
        lastKey = b.lastKey;
        if (!lastKey) break;
      }
      return out;
    };
    expect((await all(tA)).filter((e) => e.employee_id === eid || e.email === ids.email).length, 'A\'s employee list has the person once').toBe(1);
    expect((await all(tB)).some((e) => e.employee_id === eid || e.email === ids.email), 'B\'s list does not').toBe(false);
    expect((await api(empApi, tB, 'GET', `/v1/employees/${eid}`)).status(), 'B reads the employee: 404').toBe(404);
    const bModules = (await (await api(empApi, tB, 'GET', '/v1/company/modules')).json()) as { modules?: string[] };
    const bOffer = await api(tfApi, tB, 'GET', `/v1/offers/${ids.offer}`);
    // T-230B.13: in the main dev run company B has Recruitment off, so every Recruitment route answers 403 before the company check.
    const want = (bModules.modules ?? []).includes('recruitment') ? 404 : 403;
    test.info().annotations.push({ type: 'company B', description: `Recruitment ${want === 404 ? 'on' : 'off'}: B's offer read answers ${bOffer.status()}` });
    expect(bOffer.status(), `company B reads A's offer (Recruitment ${want === 404 ? 'on' : 'off'} for B)`).toBe(want);
    expect(await bOffer.text(), 'nothing of the person in B\'s answer').not.toContain(ids.lastName);
  });
});
