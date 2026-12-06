import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { ON_DEV } from './support/fixtures';
import { COMPANY_ID, companyIdIn, enter, quiet, signInAs, watchErrors, type Who } from './support/rec-ui/harness';
import { KIT } from './support/rec-ui-05/kit';
import { D, P, main, norm, seedDrafts, type FlagsFake } from './support/rec-ui-05/flags-fake';
import {
  A_ID, HIDDEN_IDS, LISTED, SEED_PERSON, SHOWN, TEXT, V, cardOf, cardText, cards, controls, details, esc, expect, order, seedActions, test,
  type Action, type ActionsFake,
} from './support/rec-ui-05.3/actions-fake';

/**
 * REC-UI-05 step B · Batsi's Recruitment proposals on "Waiting for you" (Jira NH-324, epic NH-223, amber). Lock acceptance-lock/rec-ui-05.3.
 * Spec: onboarding-cards/specs/REC-UI-05-stepB.md rules 1 to 9, AC-1 to AC-14, with the spec check's fixes F-1 to F-6 (passed, round 2).
 * Words: spec section 4; U-20 to U-23 as taken on 6 Dec (ask-batsi-chat/DECISIONS.md). Where the spec is silent, cards/rec-ui-05.3.md
 * says what these tests take (D-T-053.1 to D-T-053.8); the builder builds exactly that.
 *
 * Every test runs at 1280 and 390 wide unless it says why not. Page time is 19 Nov 2026 10:00 in Johannesburg (the harness).
 * AC-14 runs on pepla-dev only. No test calls Bedrock or any paid AI (the flags fixture refuses and counts every model call).
 */

const REPO = join(__dirname, '..', '..', '..');
const read = (...p: string[]) => readFileSync(join(REPO, ...p), 'utf8');
const phone = () => test.info().project.name === 'phone-390';
const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');

type Fx = { page: Page; signIn: Parameters<typeof enter>[1]; cognito: Parameters<typeof enter>[2]; modules: Parameters<typeof enter>[3]; hire: Parameters<typeof enter>[4]; flags: FlagsFake | null; actions: ActionsFake | null };

/** A draft card in `order()`: its first 24 characters. */
const dk = (id: string) => `draft: ${norm(seedDrafts().find((d) => d.id === id)!.body).slice(0, 24).trim()}`;
const h1 = (page: Page): Locator => page.locator('main h1').first();
const btn = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const IDS = /\b(act-[\w-]+|cand-[a-z0-9-]+|CAND-[A-Z0-9]+|role-[a-z-]+)\b/;
const CODES = /\b(MOVE_STAGE|NOT_HIRED|DRAFT_OFFER|ADD_CANDIDATE|ACCEPT_DOCUMENT|PENDING_APPROVAL|APPROVED|REJECTED|EXPIRED|INTERVIEW|SCREENING|CHOSE_ANOTHER|BATSI|AGENT|RAN|REFUSED|FAILED|STALE|NOT_ALLOWED|RUN_FAILED)\b/;

async function as(fx: Fx, who: Who = P.recruiter): Promise<void> {
  fx.actions?.assign(who);
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, who);
}
/** Waiting for you, with its first card drawn and the page's reads done. */
async function openWaiting(page: Page, expectCards = true): Promise<void> {
  await page.goto('/hire/waiting');
  await expect(h1(page)).toHaveText(V.waiting);
  if (expectCards) await expect(cards(page).first()).toBeVisible();
  await quiet(page);
}
/** A card of this seed, by action id. */
const card = (page: Page, id: string): Locator => cardOf(page, SHOWN[id]!.title);
/** A's own proposal: proposed by the signed-in Recruiter. */
function mine(): Action {
  const a = seedActions().find((x) => x.action_id === A_ID.move)!;
  return { ...a, action_id: A_ID.mine, created_at: '2026-11-19T07:10:00.000Z', by: P.recruiter.email, params: { candidate_id: 'cand-amahle', to: 'SCREENING', reason: 'Asked for by me.' }, candidate_id: 'cand-amahle', candidate_name: 'Amahle Dlamini' };
}
const MINE_TITLE = V.title.MOVE_STAGE('Amahle Dlamini', 'Screening');
/** The approve and reject requests of one action. */
const answersOf = (actions: ActionsFake, id: string) => actions.requests.filter((c) => c.method === 'POST' && c.path.includes(`/actions/${id}/`));
/** The page's state after an answer: the card holds no button. */
async function noButtons(c: Locator, where: string): Promise<void> {
  await expect(c.locator('button, a[href]').filter({ visible: true }), `${where}: no buttons after the answer`).toHaveCount(0);
}
/**
 * The gate for tests whose people or pages make no request of this card: they would pass on develop too (standing line 1), so each
 * also proves the card's own change is there: a file under features/recruitment reads GET /agent/v1/actions.
 */
function gate(): void {
  const dir = join(REPO, 'pepla-web', 'src', 'app', 'features', 'recruitment');
  const files = (d: string): string[] => readdirSync(d).flatMap((n) => { const f = join(d, n); return statSync(f).isDirectory() ? files(f) : [f]; });
  const readers = files(dir).filter((f) => f.endsWith('.ts') && /agent\/v1\/actions/.test(readFileSync(f, 'utf8')));
  expect(readers.length, 'gate: the card\'s change is built (a file under features/recruitment reads /agent/v1/actions)').toBeGreaterThan(0);
}
const refusalState = async (c: Locator, where: string) => {
  await expect(c, `${where}: "Did not go through"`).toContainText(V.notThrough);
  await expect(c, `${where}: the refusal line`).toContainText(V.nothingChanged);
  await expect(c, `${where}: never "Approved by"`).not.toContainText('Approved by');
  await noButtons(c, where);
};
const unknownState = async (c: Locator, name: string, where: string) => {
  await expect(c, `${where}: "Did not go through"`).toContainText(V.notThrough);
  await expect(c, `${where}: the U-22 line`).toContainText(V.mayNotHaveFinished(name));
  await expect(c, `${where}: never "Nothing was changed" (it may be untrue)`).not.toContainText('Nothing was changed');
  await expect(c, `${where}: never "Approved by"`).not.toContainText('Approved by');
  await noButtons(c, where);
};

// ================================================================ AC-1 One list (rules 1 and 2)
test.describe('AC-1 One list', () => {
  test.beforeEach(noBackendOnly);

  test('AC-1 Two drafts and three open Batsi proposals show as one list, newest first; expired, approved, rejected, another type and another source never show; "Suggested by Batsi" and the U-20 title on each; the note once at the bottom', async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
    flags!.drafts = flags!.drafts.filter((d) => d.id !== D.amahle);
    actions!.only([...LISTED, ...HIDDEN_IDS, A_ID.bMove]);
    await as(fx);
    await openWaiting(page);
    // Lwazi's draft 19 Nov 06:00, Kagiso's 18 Nov 08:00 (UTC); proposals 19 Nov 07:00, 18 Nov 12:00, 17 Nov 09:00.
    expect(await order(page), 'newest first, drafts and proposals together').toEqual([
      SHOWN[A_ID.move]!.title, dk(D.lwazi), SHOWN[A_ID.notHired]!.title, dk(D.kagiso), SHOWN[A_ID.offer]!.title,
    ]);
    const marks = await cards(page).evaluateAll((els) => els.map((el) => (el.querySelector('.pp-agent-mark')?.textContent ?? '').replace(/[\s ]+/g, ' ').trim()));
    expect(marks, '"Suggested by Batsi" on every card').toEqual(Array(5).fill(V.suggested));
    for (const id of LISTED) await expect(card(page, id), id).toHaveCount(1);
    const text = await main(page).innerText();
    for (const t of ['Zanele Pillay', 'Karabo Jacobs', 'Ntombi Dlamini', 'Vusi Naidoo', 'Hlengiwe Sibiya', 'An expired one.', 'From another source.']) expect(text, `"${t}" never shows`).not.toContain(t);
    await expect(main(page).getByText(V.note, { exact: true })).toHaveCount(1);
    const last = await cards(page).last().boundingBox();
    const note = await main(page).getByText(V.note, { exact: true }).boundingBox();
    expect(note!.y, 'the note is below the cards').toBeGreaterThanOrEqual(last!.y + last!.height - 1);
    expect(actions!.reads.length, 'the page read the actions list').toBeGreaterThan(0);
    expect(flags!.draftReads.length, 'and the drafts').toBeGreaterThan(0);
    expect(actions!.reads.every((c) => Object.keys(c.query).length === 0), 'the list is read with no query').toBe(true);
  });

  test('AC-1 With no draft at all the proposals still show, newest first, with the note once', async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
    flags!.drafts = [];
    await as(fx);
    await openWaiting(page);
    expect(await order(page)).toEqual([A_ID.move, A_ID.notHired, A_ID.offer, A_ID.add].map((id) => SHOWN[id]!.title));
    await expect(main(page).getByText(V.note, { exact: true })).toHaveCount(1);
  });
});

// ================================================================ AC-2 Full details (rule 2)
test.describe('AC-2 Full details', () => {
  test.beforeEach(noBackendOnly);

  test('AC-2 Each type shows every param that will run with its label: the stage and reason labels, the salary with its currency, both dates, the role by name; no id, code or type on screen', async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
    flags!.drafts = [];
    await as(fx);
    await openWaiting(page);
    for (const id of [A_ID.move, A_ID.notHired, A_ID.offer, A_ID.add]) {
      const c = card(page, id);
      await expect(c, id).toHaveCount(1);
      const got = await details(c);
      const want = SHOWN[id]!.pairs;
      expect(got.map(([k]) => k).sort(), `${SHOWN[id]!.title}: the labels`).toEqual(want.map(([k]) => k).sort());
      for (const [k, v] of want) {
        const dd = got.find(([x]) => x === k)?.[1] ?? '';
        if (typeof v === 'string') expect(dd, `${SHOWN[id]!.title}: ${k}`).toBe(v);
        else expect(dd, `${SHOWN[id]!.title}: ${k}`).toMatch(v);
      }
    }
    expect(hire!.calls.filter((c) => c.method === 'GET' && /\/v1\/roles\/role-warehouse$/.test(c.path)).length, 'the role name is read from GET /v1/roles/{id}').toBeGreaterThan(0);
    const text = await main(page).innerText();
    // On screen: the text, and the words a screen reader or a hover reads (aria-label, title, alt, placeholder).
    const said = await main(page).evaluate((m) => [...m.querySelectorAll('*')].flatMap((e) => ['aria-label', 'title', 'alt', 'placeholder'].map((k) => e.getAttribute(k) ?? '')).join('\n'));
    expect(text, 'no code, type or status').not.toMatch(CODES);
    expect(said, 'no code, type or status read out').not.toMatch(CODES);
    for (const t of [text, said]) {
      expect(t, 'no action, candidate or role id').not.toMatch(IDS);
      for (const a of seedActions()) expect(t, `the id ${a.action_id}`).not.toContain(a.action_id);
    }
  });

  test('AC-2 An offer with no currency shows no salary line, and the rest of its details; a role the roles read does not find leaves the Role line out', async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
    flags!.drafts = [];
    actions!.only([A_ID.offer, A_ID.add]);
    const offer = actions!.action(A_ID.offer);
    const { currency: _c, ...noCurrency } = offer.params;
    offer.params = noCurrency;
    actions!.action(A_ID.add).params['role_id'] = 'role-b-dispatch';
    await as(fx);
    await openWaiting(page);
    const got = await details(card(page, A_ID.offer));
    expect(got.map(([k]) => k).sort(), 'no Salary line').toEqual([V.label.benefits, V.label.expiry, V.label.start].sort());
    expect(await cardText(card(page, A_ID.offer)), 'no amount anywhere on the card').not.toMatch(/650[\s,]?000/);
    const add = await details(card(page, A_ID.add));
    expect(add.map(([k]) => k).sort(), 'no Role line for a role that is not found').toEqual([V.label.email, V.label.first, V.label.last, V.label.phone, V.label.source].sort());
    expect(await main(page).innerText()).not.toMatch(IDS);
  });
});

// ================================================================ AC-3 Plain text (rule 3)
test.describe('AC-3 Plain text', () => {
  test.beforeEach(noBackendOnly);

  test('AC-3 Markup in a reason, a note, benefits, a name, an email and a source shows exactly as written: no such element, no request to /x, no dialog', async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
    flags!.drafts = [];
    const B = '<b>x</b>', IMG = '<img src=/x onerror=alert(1)>', A = '<a href="https://example.org/x">here</a>';
    actions!.action(A_ID.move).params['reason'] = `Ready ${B} now`;
    actions!.action(A_ID.notHired).params['note'] = `See ${A}`;
    actions!.action(A_ID.offer).params['benefits'] = `Medical ${IMG}`;
    const add = actions!.action(A_ID.add).params;
    add['first_name'] = '<i>Lerato</i>';
    add['email'] = `lerato${B}@example.org`;
    add['source'] = `Referral ${IMG}`;
    const dialogs: string[] = [];
    const toX: string[] = [];
    page.on('dialog', (d) => { dialogs.push(d.message()); void d.dismiss(); });
    page.on('request', (r) => { if (new URL(r.url()).pathname === '/x') toX.push(r.url()); });
    await as(fx);
    await openWaiting(page);
    const text = await main(page).innerText();
    for (const s of [`Ready ${B} now`, `See ${A}`, `Medical ${IMG}`, `lerato${B}@example.org`, `Referral ${IMG}`, V.title.ADD_CANDIDATE('<i>Lerato</i> Mokoena')]) expect(text, `"${s}" as text`).toContain(s);
    await expect(cards(page).locator('b, i, img, a[href*="example.org"], script, iframe'), 'no element made from the text').toHaveCount(0);
    expect(toX, 'no request to /x').toEqual([]);
    expect(dialogs, 'no dialog').toEqual([]);
  });
});

// ================================================================ AC-4 Approve once (rule 4)
test.describe('AC-4 Approve once', () => {
  test.beforeEach(noBackendOnly);

  test('AC-4 One press sends one approve with no Idempotency-Key and no body of its own; the button is busy while the answer is held and a second press sends nothing; RAN shows "Approved" and "Approved by" the signed-in person, and no buttons', async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
    flags!.drafts = [];
    await as(fx);
    await openWaiting(page);
    const c = card(page, A_ID.move);
    expect(await controls(c), 'Approve and Decline, nothing else').toEqual([V.approve, V.decline]);
    actions!.refuse({ method: 'POST', path: /\/approve$/, hold: true });
    const approve = btn(c, V.approve);
    await approve.click();
    await expect.poll(() => actions!.heldCount, { message: 'the approve reached the server' }).toBe(1);
    const busy = await approve.evaluate((b) => b.getAttribute('aria-busy') === 'true' || (b as HTMLButtonElement).disabled || b.getAttribute('aria-disabled') === 'true');
    expect(busy, 'Approve is busy while the answer is on its way').toBe(true);
    await approve.dispatchEvent('click');
    await approve.click({ force: true }).catch(() => undefined);
    await page.waitForTimeout(500);
    expect(actions!.approves.length, 'a second press sends nothing').toBe(1);
    await expect(c, 'the card stays until the answer').toHaveCount(1);
    await expect(c).not.toContainText('Approved by');
    actions!.release();
    await expect(c).toContainText(V.approvedBy(P.recruiter.full));
    await expect(c.getByText(V.approved, { exact: true }).first()).toBeVisible();
    await noButtons(c, 'RAN');
    const call = actions!.approves[0]!;
    expect(call.path).toBe(`/agent/v1/actions/${A_ID.move}/approve`);
    expect(call.idempotencyKey, 'no Idempotency-Key').toBeNull();
    expect(Object.keys(call.query)).toEqual([]);
    expect(actions!.approves.length + actions!.rejects.length, 'one request in all').toBe(1);
    expect(actions!.action(A_ID.move).status).toBe('APPROVED');
    await quiet(page);
    expect(actions!.approves.length, 'no retry').toBe(1);
  });

  test('AC-4 Approving one card leaves the other cards waiting with their own buttons', async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
    flags!.drafts = [];
    await as(fx);
    await openWaiting(page);
    await btn(card(page, A_ID.notHired), V.approve).click();
    await expect(card(page, A_ID.notHired)).toContainText(V.approvedBy(P.recruiter.full));
    for (const id of [A_ID.move, A_ID.offer, A_ID.add]) expect(await controls(card(page, id)), id).toEqual([V.approve, V.decline]);
    expect(actions!.approves.map((c) => c.path)).toEqual([`/agent/v1/actions/${A_ID.notHired}/approve`]);
  });
});

// ================================================================ AC-5 Run status decides (rule 4)
test.describe('AC-5 Run status decides', () => {
  test.beforeEach(noBackendOnly);

  for (const code of ['STALE', 'NOT_ALLOWED'] as const) {
    test(`AC-5 A 200 with REFUSED ${code} shows the refusal state, never "Approved by", and no code`, async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
      flags!.drafts = [];
      actions!.action(A_ID.move).runAs = { run_status: 'REFUSED', error_code: code };
      await as(fx);
      await openWaiting(page);
      await btn(card(page, A_ID.move), V.approve).click();
      await refusalState(card(page, A_ID.move), `REFUSED ${code}`);
      expect(await main(page).innerText()).not.toMatch(CODES);
      expect(actions!.approves.length).toBe(1);
    });
  }

  const UNKNOWN: Array<[string, (a: ActionsFake) => void]> = [
    ['a 200 with FAILED RUN_FAILED', (a) => { a.action(A_ID.offer).runAs = { run_status: 'FAILED', error_code: 'RUN_FAILED' }; }],
    ['a 500', (a) => a.refuse({ method: 'POST', path: /\/approve$/, status: 500 })],
    ['a 502', (a) => a.refuse({ method: 'POST', path: /\/approve$/, status: 502, body: { message: 'Internal server error' } })],
    ['no answer (the connection drops)', (a) => a.refuse({ method: 'POST', path: /\/approve$/, abort: true })],
  ];
  for (const [label, set] of UNKNOWN) {
    test(`AC-5 After ${label} the card shows "Did not go through" and the U-22 line with the candidate's name, never "Nothing was changed"`, async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
      flags!.drafts = [];
      set(actions!);
      await as(fx);
      await openWaiting(page);
      await btn(card(page, A_ID.offer), V.approve).click();
      await unknownState(card(page, A_ID.offer), SHOWN[A_ID.offer]!.name, label);
      expect(await main(page).innerText()).not.toMatch(CODES);
      await quiet(page);
      expect(actions!.approves.length, 'one request, no retry').toBe(1);
    });
  }

  test('AC-5 An add proposal that may not have finished names the person it would add in the U-22 line', async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
    flags!.drafts = [];
    actions!.action(A_ID.add).runAs = { run_status: 'FAILED', error_code: 'RUN_FAILED' };
    await as(fx);
    await openWaiting(page);
    await btn(card(page, A_ID.add), V.approve).click();
    await unknownState(card(page, A_ID.add), 'Lerato Mokoena', 'FAILED add');
  });
});

// ================================================================ AC-6 Refusals (rule 4)
test.describe('AC-6 Refusals', () => {
  test.beforeEach(noBackendOnly);

  test('AC-6 A 409 EXPIRED shows "Expired", not the refusal state, and no buttons; one request', async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
    flags!.drafts = [];
    await as(fx);
    await openWaiting(page);
    actions!.action(A_ID.move).status = 'EXPIRED';
    await btn(card(page, A_ID.move), V.approve).click();
    const c = card(page, A_ID.move);
    await expect(c.getByText(V.expired, { exact: true }).first()).toBeVisible();
    await expect(c).not.toContainText(V.notThrough);
    await expect(c).not.toContainText('Approved by');
    await noButtons(c, '409 EXPIRED');
    expect(answersOf(actions!, A_ID.move).map((x) => x.status)).toEqual([409]);
  });

  const REFUSED: Array<[string, (a: ActionsFake) => void]> = [
    ['a 409 APPROVED (someone else approved it first)', (a) => { a.action(A_ID.notHired).status = 'APPROVED'; }],
    ['a 403 (the server says this person may not)', (a) => a.refuse({ method: 'POST', path: /\/approve$/, status: 403, body: { error: 'Forbidden' } })],
    ['a 404 (the server no longer finds it)', (a) => a.refuse({ method: 'POST', path: /\/approve$/, status: 404, body: { error: 'Not found' } })],
  ];
  for (const [label, set] of REFUSED) {
    test(`AC-6 After ${label} the card shows the refusal state and no buttons; one request`, async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
      flags!.drafts = [];
      await as(fx);
      await openWaiting(page);
      set(actions!);
      await btn(card(page, A_ID.notHired), V.approve).click();
      await refusalState(card(page, A_ID.notHired), label);
      await quiet(page);
      expect(answersOf(actions!, A_ID.notHired).length, 'one request').toBe(1);
    });
  }
});

// ================================================================ AC-7 Decline (rule 5)
test.describe('AC-7 Decline', () => {
  test.beforeEach(noBackendOnly);

  test('AC-7 Decline sends one reject with an empty body, no dialog and no reason box; the card leaves on the answer, not the click', async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
    flags!.drafts = [];
    const dialogs: string[] = [];
    page.on('dialog', (d) => { dialogs.push(d.message()); void d.dismiss(); });
    await as(fx);
    await openWaiting(page);
    actions!.refuse({ method: 'POST', path: /\/reject$/, hold: true });
    await btn(card(page, A_ID.offer), V.decline).click();
    await expect.poll(() => actions!.heldCount, { message: 'the reject reached the server' }).toBe(1);
    await expect(card(page, A_ID.offer), 'still there while the answer is on its way').toHaveCount(1);
    await expect(page.locator('[role="dialog"], [role="alertdialog"]').filter({ visible: true }), 'no dialog').toHaveCount(0);
    await expect(main(page).locator('textarea').filter({ visible: true }), 'no reason box').toHaveCount(0);
    actions!.release();
    await expect(card(page, A_ID.offer), 'gone after the answer').toHaveCount(0);
    expect(actions!.rejects.map((c) => c.path)).toEqual([`/agent/v1/actions/${A_ID.offer}/reject`]);
    const body = actions!.rejects[0]!.body;
    expect(body === null || body === '' || (typeof body === 'object' && Object.keys(body as object).length === 0), `an empty body (got ${JSON.stringify(body)})`).toBe(true);
    expect(actions!.approves).toEqual([]);
    expect(dialogs).toEqual([]);
    for (const id of [A_ID.move, A_ID.notHired, A_ID.add]) await expect(card(page, id), `${id} stays`).toHaveCount(1);
  });

  test('AC-7 A 409 on Decline keeps the card with the refusal state and no buttons', async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
    flags!.drafts = [];
    await as(fx);
    await openWaiting(page);
    actions!.action(A_ID.move).status = 'REJECTED';
    await btn(card(page, A_ID.move), V.decline).click();
    await refusalState(card(page, A_ID.move), '409 on Decline');
    expect(answersOf(actions!, A_ID.move).map((c) => c.status)).toEqual([409]);
  });
});

// ================================================================ AC-8 Own proposal (rule 6)
test.describe('AC-8 Own proposal', () => {
  test.beforeEach(noBackendOnly);

  test('AC-8 A proposal the signed-in Recruiter asked for shows with no Approve and no Decline, and the U-23 line; nothing is sent; a colleague\'s card keeps its buttons', async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
    flags!.drafts = [];
    actions!.actions.push(mine());
    await as(fx);
    await openWaiting(page);
    const own = cardOf(page, MINE_TITLE);
    await expect(own).toHaveCount(1);
    expect(await controls(own), 'no button on the own card').toEqual([]);
    await expect(own.getByText(V.ownCard, { exact: true })).toBeVisible();
    await expect(main(page).getByText(V.ownCard, { exact: true }), 'only on the own card').toHaveCount(1);
    expect(await controls(card(page, A_ID.move))).toEqual([V.approve, V.decline]);
    await quiet(page);
    expect(answersOf(actions!, A_ID.mine), 'no request for the own card').toEqual([]);
  });

  test('AC-8 The same proposal, seen by another Recruiter, has Approve and Decline and no U-23 line', async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
    flags!.drafts = [];
    actions!.actions.push(mine());
    flags!.assign(P.recruiter2);
    await as(fx, P.recruiter2);
    await openWaiting(page);
    expect(await controls(cardOf(page, MINE_TITLE))).toEqual([V.approve, V.decline]);
    await expect(main(page).getByText(V.ownCard, { exact: true })).toHaveCount(0);
  });
});

// ================================================================ AC-9 No Edit (rule 7)
test.describe('AC-9 No Edit', () => {
  test.beforeEach(noBackendOnly);

  test('AC-9 No Edit on any proposal, drafts keep theirs; after approving, declining and visiting the page, no PATCH or PUT went to /agent/', async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
    await as(fx);
    await openWaiting(page);
    for (const id of [A_ID.move, A_ID.notHired, A_ID.offer, A_ID.add]) expect(await controls(card(page, id)), id).not.toContain(V.edit);
    const draftCards = cards(page).filter({ has: page.locator('.pp-proposal__quote') });
    await expect(draftCards).toHaveCount(3);
    for (let i = 0; i < 3; i++) expect(await controls(draftCards.nth(i))).toEqual([V.decline, V.edit]);
    await btn(card(page, A_ID.move), V.approve).click();
    await expect(card(page, A_ID.move)).toContainText(V.approvedBy(P.recruiter.full));
    await btn(card(page, A_ID.add), V.decline).click();
    await expect(card(page, A_ID.add)).toHaveCount(0);
    await quiet(page);
    const writes = actions!.agentRequests.filter((r) => !['GET', 'POST'].includes(r.method));
    expect(writes.map((r) => `${r.method} ${r.path}`), 'no PATCH or PUT to /agent/').toEqual([]);
    const posts = actions!.agentRequests.filter((r) => r.method === 'POST').map((r) => r.path).sort();
    expect(posts, 'the only writes are the approve and the reject').toEqual([`/agent/v1/actions/${A_ID.add}/reject`, `/agent/v1/actions/${A_ID.move}/approve`].sort());
  });
});

// ================================================================ AC-10 Reads fail apart (rules 1 and 8)
test.describe('AC-10 Reads fail apart', () => {
  test.beforeEach(noBackendOnly);

  for (const [status, label] of [[403, '403'], [404, '404'], [500, '500'], [0, 'no answer']] as const) {
    test(`AC-10 The actions read fails with ${label}: the drafts show as normal, no proposal and no new words`, async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
      const errors = watchErrors(page);
      actions!.refuse({ method: 'GET', path: /\/agent\/v1\/actions$/, always: true, ...(status ? { status, body: { error: 'x' } } : { abort: true }) });
      await as(fx);
      await quiet(page); // Today's own read is done, so it is not counted below
      const before = actions!.reads.length;
      await openWaiting(page);
      expect(actions!.reads.length, 'Waiting for you itself tried the actions list (the card\'s change)').toBeGreaterThan(before);
      expect(await order(page)).toEqual([dk(D.lwazi), dk(D.kagiso), dk(D.amahle)]);
      const text = norm(await main(page).innerText());
      const drafts = flags!.drafts.filter((d) => d.company === 'A').map((d) => norm(d.body));
      let rest = text.replace(V.waiting, '').replace(V.note, '');
      for (const d of drafts) rest = rest.replace(d, '');
      rest = rest.split(V.suggested).join('').split(V.edit).join('').split(V.decline).join('').replace(/\s+/g, ' ').trim();
      expect(rest, 'no words beyond the drafts\' own').toBe('');
      expect(errors.filter((e) => !/agent|Failed to load/.test(e)), 'no app error').toEqual([]);
    });
  }

  test('AC-10 The drafts read fails: the proposals show as normal, with the note', async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
    flags!.refuse({ method: 'GET', path: /\/v1\/drafts$/, status: 500, once: false });
    await as(fx);
    await openWaiting(page);
    expect(await order(page)).toEqual([A_ID.move, A_ID.notHired, A_ID.offer, A_ID.add].map((id) => SHOWN[id]!.title));
    await expect(main(page).getByText(V.note, { exact: true })).toHaveCount(1);
    expect(await main(page).innerText()).not.toContain(V.saveFail);
  });

  test('AC-10 Today shows the "Waiting for you" link for an open proposal when no draft is open, and goes to /hire/waiting', async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
    flags!.drafts = [];
    actions!.only([A_ID.move]);
    await as(fx);
    const link = main(page).getByRole('link', { name: V.waiting, exact: true });
    await expect(link).toHaveAttribute('href', '/hire/waiting');
    expect(actions!.reads.length, 'Today read the actions list').toBeGreaterThan(0);
    await link.click();
    await expect(page).toHaveURL(/\/hire\/waiting$/);
    await expect(card(page, A_ID.move)).toHaveCount(1);
  });

  const NO_LINK: Array<[string, (a: ActionsFake) => void]> = [
    ['only rows that never show (expired, approved, rejected, another type, another source)', (a) => a.only(HIDDEN_IDS)],
    ['the actions read failing', (a) => a.refuse({ method: 'GET', path: /\/agent\/v1\/actions$/, status: 500, always: true })],
  ];
  for (const [label, set] of NO_LINK) {
    test(`AC-10 No draft and ${label}: Today has no "Waiting for you" link`, async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
      flags!.drafts = [];
      set(actions!);
      await as(fx);
      await quiet(page);
      expect(actions!.reads.length, 'Today read the actions list (the card\'s change)').toBeGreaterThan(0);
      await expect(main(page).getByRole('link', { name: V.waiting, exact: true })).toHaveCount(0);
    });
  }
});

// ================================================================ AC-11 Who (rule 9; step A rule 9)
test.describe('AC-11 Who', () => {
  test.beforeEach(noBackendOnly);

  const OUT: Array<[string, Who]> = [
    ['an approver', P.approver], ['an Employee', P.employee], ['IT-only', P.itOnly], ['HR without the tick', P.hrNoTick],
    ['the tick without HR', P.tickOnly], ['an admin-only person', P.admin], ['a Recruiter of company B (Recruitment off)', P.recruiterB],
  ];
  for (const [label, who] of OUT) {
    test(`AC-11 ${label}: sent away from /hire/waiting, no proposal on Today or anywhere, and no /agent/v1/actions request`, async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
      actions!.assign(who);
      await signInAs(fx.signIn, fx.cognito, fx.modules, fx.hire, who);
      await expect(page).toHaveURL(who.lands!);
      await quiet(page);
      await page.goto('/hire/waiting');
      await quiet(page);
      await expect(page, '/hire/waiting sends them away').toHaveURL(who.lands!);
      const html = await page.content();
      for (const id of [A_ID.move, A_ID.notHired, A_ID.offer, A_ID.add]) expect(html).not.toContain(SHOWN[id]!.title);
      expect(actions!.agentRequests.filter((r) => /\/agent\/v1\/actions/.test(r.path)).map((r) => `${r.method} ${r.path}`), 'no actions request').toEqual([]);
      gate();
    });
  }

  test('AC-11 A guest (nobody signed in) is sent to sign in from /hire/waiting and makes no actions request', async ({ page, actions }) => {
    await page.goto('/hire/waiting');
    await expect(page).toHaveURL(/\/sign-in/);
    await quiet(page);
    expect(actions!.agentRequests.filter((r) => /\/agent\/v1\/actions/.test(r.path))).toEqual([]);
    gate();
  });
});

// ================================================================ AC-12 Company walk (rule 9; step A rule 10)
test.describe('AC-12 Company walk', () => {
  test.beforeEach(noBackendOnly);

  const aWords = [...[A_ID.move, A_ID.notHired, A_ID.offer, A_ID.add].map((id) => SHOWN[id]!.title), 'Ayanda Mkhize', 'Tariro Moyo', 'Dineo Kruger', 'Lerato', TEXT.moveReason, TEXT.note, TEXT.benefits];
  async function noA(page: Page, where: string): Promise<void> {
    const html = await page.content();
    for (const n of aWords) expect(html, `${where}: "${n}" of company A`).not.toContain(n);
  }

  test('AC-12 Company B\'s Recruiter sees only B\'s proposal; B\'s approve and reject of A\'s ids answer 404, the cards show the refusal state, A\'s rows are unchanged', async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
    modules!.answers.B = ['onboarding', 'recruitment'];
    flags!.drafts = flags!.drafts.filter((d) => d.company === 'B');
    await as(fx, P.recruiterB);
    await openWaiting(page);
    const bTitle = V.title.MOVE_STAGE('Hlengiwe Sibiya', 'Screening');
    expect(await order(page)).toEqual([bTitle, dk(D.mandla)]);
    await noA(page, 'B\'s Waiting for you');
    actions!.plantedForB.push(A_ID.move, A_ID.offer);
    await page.reload();
    await expect(cards(page).first()).toBeVisible();
    await quiet(page);
    const planted = cards(page).filter({ hasText: 'A planted row.' });
    await expect(planted.first()).toBeVisible();
    const moveCard = cardOf(page, V.title.MOVE_STAGE('Hlengiwe Sibiya', 'Interview'));
    await btn(moveCard, V.approve).click();
    await refusalState(moveCard, 'B approves A\'s id');
    const offerCard = cardOf(page, V.title.DRAFT_OFFER('Hlengiwe Sibiya'));
    await btn(offerCard, V.decline).click();
    await refusalState(offerCard, 'B declines A\'s id');
    const hits = actions!.requests.filter((c) => c.method === 'POST');
    expect(hits.map((c) => `${c.path} ${c.status}`).sort()).toEqual([`/agent/v1/actions/${A_ID.move}/approve 404`, `/agent/v1/actions/${A_ID.offer}/reject 404`].sort());
    expect(actions!.action(A_ID.move).status, 'A\'s row unchanged').toBe('PENDING_APPROVAL');
    expect(actions!.action(A_ID.offer).status).toBe('PENDING_APPROVAL');
    await noA(page, 'after the refusals');
  });

  test('AC-12 No request carries a company id; approve and reject paths carry only the action id', async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
    await as(fx);
    await openWaiting(page);
    await btn(card(page, A_ID.move), V.approve).click();
    await expect(card(page, A_ID.move)).toContainText(V.approvedBy(P.recruiter.full));
    await btn(card(page, A_ID.notHired), V.decline).click();
    await expect(card(page, A_ID.notHired)).toHaveCount(0);
    const all = [...actions!.requests, ...flags!.requests, ...hire!.calls.filter((c) => c.method !== 'OPTIONS')];
    expect(actions!.requests.length).toBeGreaterThanOrEqual(3);
    for (const c of all) expect(companyIdIn(c), `${c.method} ${c.path}`).toEqual([]);
    for (const c of all) expect(c.raw).not.toContain(COMPANY_ID.A);
    for (const c of actions!.requests.filter((x) => x.method === 'POST')) expect(c.path).toMatch(new RegExp(`^/agent/v1/actions/(${esc(A_ID.move)}/approve|${esc(A_ID.notHired)}/reject)$`));
  });

  test('AC-12 A signed in, the app\'s Sign out, B signed in with no reload: none of A\'s cards, while B\'s answers are on their way or after', async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
    await as(fx);
    await openWaiting(page);
    await expect(card(page, A_ID.move)).toHaveCount(1);
    await page.goto('/hr');
    await expect(h1(page)).toBeVisible();
    await page.getByRole('button', { name: /^Your account/ }).click();
    await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in/);
    modules!.answers.B = ['onboarding', 'recruitment'];
    const who = P.recruiterB;
    if (cognito!.subOf(who.email) === undefined) cognito!.addAccount(who);
    modules!.assign(who.email, who.company);
    hire!.assign(who);
    flags!.assign(who);
    actions!.assign(who);
    actions!.refuse({ method: 'GET', path: /\/agent\/v1\/actions$/, hold: true });
    await signIn.signInAs(who);
    await expect(page).toHaveURL(who.lands!);
    // Inside the app, as the browser's Back button would: no reload.
    await page.evaluate((p) => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate', { state: {} })); }, '/hire/waiting');
    await expect(h1(page)).toHaveText(V.waiting);
    await page.waitForTimeout(600);
    await noA(page, 'Waiting for you while B\'s answers are on their way');
    actions!.release();
    await expect(cardOf(page, V.title.MOVE_STAGE('Hlengiwe Sibiya', 'Screening'))).toHaveCount(1);
    await quiet(page);
    await noA(page, 'Waiting for you after B\'s answers');
  });
});

// ================================================================ AC-13 Phone, kit, words, no model
test.describe('AC-13 Phone, kit, words, no model', () => {
  test.beforeEach(noBackendOnly);

  const DS = join(__dirname, '..', '..', 'src', 'styles', 'design-system');
  const known = (): Set<string> => new Set(['components.css', 'tokens/base.css'].flatMap((f) => readFileSync(join(DS, f), 'utf8').match(/\.pp-[a-z0-9_-]+/g) ?? []).map((c: string) => c.slice(1)));
  const kitCard = (): readonly string[] => (KIT.screens as Record<string, Record<string, readonly string[]>>)[phone() ? 'Proposals waiting (phone)' : 'Proposals waiting']!['card']!;

  test('AC-13 At 390 wide every card, title, detail, line and button is visible, not under the top bar, and the page does not scroll sideways (waiting, and after each answer)', async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
    test.skip(!phone(), 'Phone only: rule 12 of step A, the 390 wide check.');
    const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
    actions!.actions.push(mine());
    actions!.action(A_ID.offer).runAs = { run_status: 'FAILED', error_code: 'RUN_FAILED' };
    actions!.action(A_ID.notHired).runAs = { run_status: 'REFUSED', error_code: 'STALE' };
    await as(fx);
    await openWaiting(page);
    await reachable(page, 'Waiting for you');
    await btn(card(page, A_ID.move), V.approve).click();
    await expect(card(page, A_ID.move)).toContainText(V.approvedBy(P.recruiter.full));
    await btn(card(page, A_ID.offer), V.approve).click();
    await expect(card(page, A_ID.offer)).toContainText(V.notThrough);
    await btn(card(page, A_ID.notHired), V.approve).click();
    await expect(card(page, A_ID.notHired)).toContainText(V.nothingChanged);
    await reachable(page, 'Waiting for you after the answers');
  });

  test('AC-13 Each proposal card is the kit "Proposals waiting" card (article.pp-card.pp-proposal, header, mark, title, footer) with only design system parts; its details are a dl', async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
    await as(fx);
    await openWaiting(page);
    const have = known();
    for (const id of [A_ID.move, A_ID.notHired, A_ID.offer, A_ID.add]) {
      const c = card(page, id);
      const got = await c.evaluate((el) => ({
        tag: el.tagName.toLowerCase(), role: el.getAttribute('role'),
        classes: [...new Set([el, ...el.querySelectorAll('*')].flatMap((e) => [...e.classList]).filter((x) => x.startsWith('pp-')))],
        other: [...new Set([el, ...el.querySelectorAll('*')].flatMap((e) => [...e.classList]).filter((x) => !/^(pp-|ng-|lucide)/.test(x)))],
        styled: [...el.querySelectorAll('[style]')].filter((e) => !/^(--[\w-]+:[^;]*;?\s*)+$/.test(e.getAttribute('style') ?? '')).map((e) => e.tagName.toLowerCase()),
        dl: el.querySelectorAll('dl').length,
        headerHasTitle: !!el.querySelector('.pp-card__header .pp-proposal__titles .pp-agent-mark') && !!el.querySelector('.pp-card__header .pp-proposal__titles .pp-proposal__title'),
        footerHasButtons: !!el.querySelector('.pp-card__footer button'),
      }));
      expect(got.tag === 'article' || got.role === 'article', `${id}: an article`).toBe(true);
      const want = kitCard().filter((k) => k !== 'pp-proposal__quote' && !/^pp-button--/.test(k));
      expect(want.filter((k) => !got.classes.includes(k)), `${id}: the kit card's parts`).toEqual([]);
      expect(got.headerHasTitle, `${id}: the mark and title in the header`).toBe(true);
      expect(got.footerHasButtons, `${id}: the buttons in the footer`).toBe(true);
      expect(got.dl, `${id}: the details are a dl`).toBeGreaterThan(0);
      expect(got.classes.filter((k) => !have.has(k)), `${id}: every pp-* class exists in the design system`).toEqual([]);
      expect(got.other, `${id}: no class outside the design system`).toEqual([]);
      expect(got.styled, `${id}: no style attribute that sets a look`).toEqual([]);
    }
  });

  test('AC-13 Only section 4\'s words: on a waiting card, the mark, the title, the labels and values, Approve and Decline (plus the U-23 line on the own card); after each answer, only its outcome words', async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
    flags!.drafts = [];
    actions!.actions.push(mine());
    actions!.action(A_ID.offer).runAs = { run_status: 'FAILED', error_code: 'RUN_FAILED' };
    actions!.action(A_ID.notHired).runAs = { run_status: 'REFUSED', error_code: 'STALE' };
    await as(fx);
    await openWaiting(page);
    const FIXED = [V.suggested, V.approve, V.decline, V.waiting];
    const rest = async (c: Locator, allowed: string[], salary = false): Promise<string> => {
      let t = await cardText(c);
      for (const w of [...allowed].sort((x, y) => y.length - x.length)) t = t.split(w).join(' ');
      if (salary) t = t.replace(/(ZAR|R)?\s?650[\s,]?000(\.00)?\s?(ZAR)?/, ' ').replace(/\b11 Jan(uary)? 2027\b/, ' ').replace(/\b27 Nov(ember)? 2026\b/, ' ');
      return t.replace(/\s+/g, ' ').trim();
    };
    for (const id of [A_ID.move, A_ID.notHired, A_ID.offer, A_ID.add]) {
      const s = SHOWN[id]!;
      const words = [...FIXED, s.title, ...s.pairs.flatMap(([k, v]) => (typeof v === 'string' ? [k, v] : [k]))];
      expect(await rest(card(page, id), words, id === A_ID.offer), `${s.title}: no other words`).toBe('');
    }
    expect(await rest(cardOf(page, MINE_TITLE), [...FIXED, MINE_TITLE, V.ownCard, V.label.stage, 'Screening', V.label.reason, 'Asked for by me.']), 'the own card').toBe('');
    await btn(card(page, A_ID.move), V.approve).click();
    await expect(card(page, A_ID.move)).toContainText(V.approvedBy(P.recruiter.full));
    await btn(card(page, A_ID.offer), V.approve).click();
    await expect(card(page, A_ID.offer)).toContainText(V.notThrough);
    await btn(card(page, A_ID.notHired), V.approve).click();
    await expect(card(page, A_ID.notHired)).toContainText(V.nothingChanged);
    const after = (id: string, extra: string[]) => [V.suggested, SHOWN[id]!.title, ...SHOWN[id]!.pairs.flatMap(([k, v]) => (typeof v === 'string' ? [k, v] : [k])), ...extra];
    expect(await rest(card(page, A_ID.move), after(A_ID.move, [V.approvedBy(P.recruiter.full), V.approved])), 'Approved').toBe('');
    expect(await rest(card(page, A_ID.offer), after(A_ID.offer, [V.mayNotHaveFinished('Dineo Kruger'), V.notThrough]), true), 'Did not go through, unknown').toBe('');
    expect(await rest(card(page, A_ID.notHired), after(A_ID.notHired, [V.nothingChanged, V.notThrough])), 'Did not go through, refused').toBe('');
  });

  test('AC-13 The page, an approve and a decline call no model and no chat route, and nothing outside /agent/v1/actions under /agent/', async ({ page, signIn, cognito, modules, hire, flags, actions }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, flags, actions };
    const seen: string[] = [];
    page.on('request', (r) => { const u = new URL(r.url()); if (/bedrock|anthropic|openai|generativelanguage/.test(u.hostname) || /ai-chat|\/chat(s)?(\/|$)/.test(u.pathname)) seen.push(r.url()); });
    await as(fx);
    await openWaiting(page);
    await btn(card(page, A_ID.move), V.approve).click();
    await expect(card(page, A_ID.move)).toContainText(V.approvedBy(P.recruiter.full));
    await btn(card(page, A_ID.add), V.decline).click();
    await expect(card(page, A_ID.add)).toHaveCount(0);
    await quiet(page);
    expect(seen, 'no model or chat request').toEqual([]);
    expect(flags!.modelCalls).toEqual([]);
    expect(actions!.agentRequests.filter((r) => !/^\/agent\/v1\/actions(\/[^/]+\/(approve|reject))?$/.test(r.path)).map((r) => `${r.method} ${r.path}`), 'nothing else under /agent/').toEqual([]);
    expect(actions!.agentRequests.some((r) => r.path === '/agent/v1/actions/pending'), 'never the old /pending route').toBe(false);
  });
});

/** Everything that may not move on a 390 wide screen (as step A's rule 12 check). */
async function reachable(page: Page, where: string): Promise<void> {
  const problems = await page.evaluate(async () => {
    const out: string[] = [];
    const width = document.documentElement.clientWidth;
    const bar = document.querySelector('pp-top-navigation')?.getBoundingClientRect();
    const sel = ['h1', '[role="heading"]', 'button', 'a[href]', 'dt', 'dd', 'p', '.pp-proposal__title', '.pp-agent-mark', '.pp-lozenge'].map((s) => `main .pp-proposal ${s}, main ${s}`).join(',');
    const targets = [...new Set(document.querySelectorAll<HTMLElement>(sel))].filter((el) => {
      const b = el.getBoundingClientRect();
      return b.width > 0 && b.height > 0 && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[inert],[hidden],[aria-hidden="true"],.pp-visually-hidden');
    });
    for (const el of targets) {
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      await new Promise((go) => requestAnimationFrame(() => requestAnimationFrame(go)));
      const b = el.getBoundingClientRect();
      const label = `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)}"`;
      if (b.left < -1 || b.right > width + 1) out.push(`${label} is cut off sideways (${Math.round(b.left)} to ${Math.round(b.right)})`);
      if (bar && b.top < bar.bottom - 1 && b.bottom > 0) out.push(`${label} is under the top bar`);
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === 'hidden') out.push(`${label} is clipped`);
      if (!el.matches('button, a[href]')) continue;
      const x = Math.min(Math.max(b.left + b.width / 2, 1), width - 1), y = Math.min(Math.max(b.top + b.height / 2, 1), innerHeight - 1);
      const hit = document.elementFromPoint(x, y);
      if (hit && !el.contains(hit) && !hit.contains(el)) out.push(`${label} is covered by ${hit.tagName.toLowerCase()}.${String(hit.className).slice(0, 40)}`);
    }
    window.scrollTo(0, 0);
    if (document.documentElement.scrollWidth > width + 1) out.push(`the page scrolls sideways (${document.documentElement.scrollWidth} wide)`);
    return out;
  });
  expect(problems, where).toEqual([]);
}

// ================================================================ AC-14 pepla-dev (the one dev test)
test.describe('AC-14 pepla-dev', () => {
  const ids = JSON.parse(readFileSync(join(__dirname, 'support', 'rec-ui-05.3', 'dev-ids.json'), 'utf8')) as {
    firstName: string; colleagueReason: string; ownReason: string; desktop: Record<string, string>; phone: Record<string, string>;
  };

  test('AC-14 The dev seed puts back, per width, one candidate in Screening and two open Batsi MOVE_STAGE proposals (one by a seed person, one by the Recruiter robot), tagged as seed, for the ids dev-ids.json names (text check)', async () => {
    test.skip(ON_DEV, 'A text check of the repository: the no-backend run.');
    const seed = read('scripts', 'ci', 'seed-dev.py');
    expect(seed, 'the seed reads support/rec-ui-05.3/dev-ids.json').toMatch(/"rec-ui-05\.3"\s*\/\s*"dev-ids\.json"/);
    const fn = /def seed_rec_ui053\([\s\S]*?(?=\ndef )/.exec(seed)?.[0] ?? '';
    expect(fn, 'a seed_rec_ui053 function').not.toBe('');
    for (const k of ['candidate', 'action', 'ownAction', 'lastName', 'firstName', 'colleagueReason', 'ownReason']) expect(fn, `it uses ${k}`).toContain(`"${k}"`);
    expect(fn, 'it writes naleko-pending-actions').toContain('naleko-pending-actions');
    expect(fn, 'MOVE_STAGE rows').toMatch(/"type":\s*\{"S":\s*"MOVE_STAGE"\}/);
    expect(fn, 'waiting').toMatch(/"status":\s*\{"S":\s*"PENDING_APPROVAL"\}/);
    expect(fn, 'from Batsi').toMatch(/"proposed_by_kind":\s*\{"S":\s*"BATSI"\}/);
    expect(fn, 'a candidate in Screening').toMatch(/"currentStage":\s*\{"S":\s*"SCREENING"\}/);
    expect(fn, 'an expiry').toContain('expiresAt');
    expect(fn, 'tagged as seed').toContain('SEED_TAG');
    expect(seed, 'and the seed runs it with the robot\'s person').toMatch(/\n\s+seed_rec_ui053\(ddb, tid, user_sub\(cognito, naleko, "hr"\)\)/);
  });

  test('AC-14 @pepla-dev The Recruiter robot sees the seed person\'s proposal with Approve and Decline and its own with neither (and the U-23 line); company B sees neither; nothing is approved or declined', async ({ page, signIn, hr }, testInfo) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers this in AC-1 to AC-13.');
    test.setTimeout(5 * 60_000);
    const mineIds = testInfo.project.name === 'desktop-1280' ? ids.desktop : ids.phone;
    const name = `${ids.firstName} ${mineIds['lastName']}`;
    const title = V.title.MOVE_STAGE(name, 'Interview');
    // The suite's blockAi aborts every /agent/v1/ request (support/fixtures.ts); let only GET /agent/v1/actions through.
    // Approve and reject stay blocked: this test never changes a row (REC-10 AC-12 proves the run).
    const posts: string[] = [];
    page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/agent/') && r.method() === 'POST') posts.push(u.pathname); });
    await page.context().route((url) => url.pathname === '/agent/v1/actions', (route) => (route.request().method() === 'GET' ? route.continue() : route.fallback()));
    const read = page.waitForResponse((r) => new URL(r.url()).pathname === '/agent/v1/actions' && r.request().method() === 'GET', { timeout: 60_000 });
    await signIn.open();
    await signIn.signInAs(hr);
    await expect(page).toHaveURL('/hr');
    await page.goto('/hire/waiting');
    expect((await read).status(), 'the real agent API answers the list (CORS and sign-in)').toBe(200);
    await expect(h1(page)).toHaveText(V.waiting);
    const colleague = cardOf(page, title).filter({ hasText: ids.colleagueReason });
    const own = cardOf(page, title).filter({ hasText: ids.ownReason });
    await expect(colleague, 'the seed person\'s proposal').toHaveCount(1, { timeout: 30_000 });
    await expect(own, 'the robot\'s own proposal').toHaveCount(1);
    expect(await controls(colleague)).toEqual([V.approve, V.decline]);
    expect(await controls(own)).toEqual([]);
    await expect(own.getByText(V.ownCard, { exact: true })).toBeVisible();
    expect(await main(page).innerText()).not.toMatch(IDS);
    expect(posts, 'nothing approved or declined').toEqual([]);
    const env = (k: string) => process.env[k] ?? '';
    const b = { email: env('E2E_HR_B_EMAIL'), password: env('E2E_HR_B_PASSWORD') };
    expect(b.email && b.password, 'company B\'s HR test login is set').toBeTruthy();
    const { forgetSignIn } = await import('./support/sign-in-again');
    await forgetSignIn(page);
    await signIn.open();
    await signIn.signInAs(b);
    await expect(page).toHaveURL('/hr');
    await page.goto('/hire/waiting');
    await quiet(page);
    const html = await page.content();
    for (const n of [name, ids.colleagueReason, ids.ownReason]) expect(html, `B sees "${n}"`).not.toContain(n);
    expect(posts).toEqual([]);
  });
});

// The no-backend file scan: the app never calls the old list for proposals, and holds no PATCH to /agent/ (rules 1 and 7).
test.describe('AC-9 and AC-1 source checks', () => {
  test('AC-9 No file under features/recruitment sends PATCH or PUT to the agent API, and Waiting for you does not read /actions/pending', async () => {
    test.skip(ON_DEV, 'A text check of the repository: the no-backend run.');
    const dir = join(REPO, 'pepla-web', 'src', 'app', 'features', 'recruitment');
    const files = (d: string): string[] => readdirSync(d).flatMap((n) => { const f = join(d, n); return statSync(f).isDirectory() ? files(f) : [f]; });
    const agent = files(dir).filter((f) => f.endsWith('.ts')).map((f) => [f, readFileSync(f, 'utf8')] as const).filter(([, s]) => /agent\/v1\/actions/.test(s));
    expect(agent.length, 'a file under features/recruitment reads /agent/v1/actions').toBeGreaterThan(0);
    for (const [f, s] of agent) {
      expect(s, `${f}: never /actions/pending`).not.toMatch(/actions\/pending/);
      expect(s, `${f}: no PATCH or PUT`).not.toMatch(/['"`](PATCH|PUT)['"`]/);
    }
  });
});
