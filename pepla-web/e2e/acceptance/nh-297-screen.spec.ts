import type { Locator, Page } from '@playwright/test';
import type { SignInPage } from './support/fixtures';
import { quiet, WHO, enter, type Cand, type HireFake } from './support/rec-ui/harness';
import { RW, main as recMain, openRecord, pageButton, personHeader, readHeader, type RecordFake } from './support/rec-ui-02/record';
import { ANY_MUST, PW, anyNotHired, headerLozenge, must, onScreenProblems, test as recordTest, waitOn } from './support/rec-ui-02/pending';
import { DW, anyDecide, choice, pressDecide, readChoices } from './support/int-ui/decide';
import { MGR, isPhone, noBackendOnly, enterAs, seedWorld, type ManagerFake } from './support/nh-301-b/world';
import { expect, test } from './support/nh-297/screen';
import type { ConfirmFake } from './support/nh-297/screen';
import type { DecideFake } from './support/nh-310/decide';

/**
 * NH-297 step B · The hiring manager confirms a waiting Not hired on their candidate's record (Jira NH-297, red; lock acceptance-lock/nh-297).
 * Spec: onboarding-cards/specs/NH-297.md (rule 6, AC-11 to AC-13, D-297.7), checks NH-297-spec-check.md (S-1, S-3) and -r2. Notes: cards/nh-297.md
 * (T-297.6 up) says what these tests take where the spec is silent. The server half (AC-1 to AC-10) is nh-297.spec.ts. Every test here runs at
 * 1280 and 390 wide unless it says why not. No test calls Bedrock or any paid AI.
 *
 * The manager's world and the fake API are support/nh-297/screen.ts (on NH-301 step B's world and NH-310's answers, used as they are). The
 * Recruiter's record is REC-UI-02 step 6's fake (support/rec-ui-02/pending.ts), also as it is.
 *
 * Pinned by the test writer where the spec is silent (cards/nh-297.md):
 *  - T-297.6 The hiring manager's "Not hired" button is found by its role and name in the person header (`pageButton`), and "waits for them"
 *            is a decision whose awaiting person is one of the company's hiring managers ("Sipho Ndlovu", id hm-sipho, who is the signed-in
 *            manager Sipho Ndlovu of NH-301's world), so the header says "Sipho Ndlovu must confirm before this is final." as it does today.
 *  - T-297.7 "The record is read again" is: one more `GET /v1/candidates/{id}` after the confirm answered 200 (not pinned to be the only one).
 *  - T-297.8 AC-13 judges the header's lozenge, the header's one button and the dialog's two buttons on the phone, with the same on-screen
 *            checks REC-UI-02 step 6 uses (not under the top bar, not cut off, not covered, no sideways scroll).
 */

const HIRE_MINE = /\/hire\/mine(\?.*)?$/;
const SIPHO = 'Sipho Ndlovu';
const WAIT_M = { kind: 'HIRING_MANAGER' as const, personId: 'hm-sipho' };
const OPEN_STAGES = ['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER'] as const;
const NAME = (stage: string) => ({ APPLIED: 'Anele Mokoena', SCREENING: 'Sibusiso Dlamini', INTERVIEW: 'Nomalanga Kunene', OFFER: 'Thuli Ngwenya' }[stage] ?? 'Unknown Person');
const ID = (key: string) => `cand-297-${key}`;
const mgrCall = (mgr: ManagerFake, id: string) => mgr.to('GET', new RegExp(`/v1/candidates/${id}$`)).length;

/** Sipho's candidates for these tests, on top of NH-301's world. Each waits for a decision unless it says otherwise. */
function seed(mgr: ManagerFake): void {
  seedWorld(mgr);
  const A = MGR.a.email;
  const at = (n: number) => new Date(mgr.now + n * 86_400_000).toISOString();
  void at;
  for (const stage of OPEN_STAGES) {
    mgr.add('A', {
      id: ID(stage.toLowerCase()), name: NAME(stage), stage, role_id: 'role-m-fleet', interviews_done: stage === 'INTERVIEW' ? 2 : undefined, interviews_required: stage === 'INTERVIEW' ? 2 : undefined,
      pending: { by: 'x', reason: 'NOT_RIGHT_SKILLS', awaiting: WAIT_M },
    }, { hm: A, can_move: stage === 'INTERVIEW', can_decide: true });
  }
  // Waits for HR (may decide): no button. Waits for the manager but the manager may not decide: no button.
  mgr.add('A', { id: ID('hr'), name: 'Hlengiwe Zondi', stage: 'INTERVIEW', role_id: 'role-m-fleet', interviews_done: 2, interviews_required: 2, pending: { by: 'x', reason: 'WITHDREW', awaiting: { kind: 'HR' } } }, { hm: A, can_decide: true });
  mgr.add('A', { id: ID('nodecide'), name: 'Mpho Nkosi', stage: 'INTERVIEW', role_id: 'role-m-fleet', interviews_done: 2, interviews_required: 2, pending: { by: 'x', reason: 'WITHDREW', awaiting: WAIT_M } }, { hm: A, decider: 'HR_ONLY', can_decide: false });
  // A closed candidate that still carries a waiting decision (stale): nothing to confirm.
  mgr.add('A', { id: ID('hired'), name: 'Hanyani Mabasa', stage: 'HIRED', role_id: 'role-m-fleet', pending: { by: 'x', reason: 'WITHDREW', awaiting: WAIT_M } }, { hm: A, can_decide: true });
  mgr.add('A', { id: ID('closed'), name: 'Nokwanda Sithebe', stage: 'NOT_HIRED', role_id: 'role-m-fleet', not_hired_reason: 'WITHDREW', pending: { by: 'x', reason: 'WITHDREW', awaiting: WAIT_M } }, { hm: A, can_decide: true });
}
type Fx = { page: Page; signIn: SignInPage; mgr: ManagerFake | null; decide: DecideFake | null; confirmFake: ConfirmFake | null };
const asManager = async (fx: Pick<Fx, 'page' | 'signIn'>) => { await enterAs(fx.page, fx.signIn, MGR.a, HIRE_MINE); await quiet(fx.page); };
async function openRec(page: Page, id: string): Promise<void> {
  await page.goto(`/hire/mine/candidates/${id}`);
  await expect(personHeader(page)).toBeVisible();
  await quiet(page);
}
const headerButton = (page: Page, name: string): Locator => personHeader(page).getByRole('button', { name, exact: true });
const WAITING = must(SIPHO);
const dialogOf = (page: Page, first: string): Locator => page.getByRole('dialog', { name: `${first} not hired`, exact: true });
const recordButton = (d: Locator): Locator => d.getByRole('button', { name: RW.recordNotHired, exact: true });

test.describe('NH-297 · AC-11 The hiring manager confirms on the record', () => {
  test.beforeEach(noBackendOnly);

  test('AC-11 On each open stage the header says "Sipho Ndlovu must confirm before this is final." and shows a "Not hired" button; the dialog opens in waiting mode and "Record not hired" is enabled with no reason chosen', async ({ page, signIn, mgr }) => {
    seed(mgr!);
    await asManager({ page, signIn });
    for (const stage of OPEN_STAGES) {
      const id = ID(stage.toLowerCase());
      await openRec(page, id);
      await expect.poll(async () => (await readHeader(page)).lozenge?.words, { message: `${stage}: the header says who must confirm` }).toBe(WAITING);
      await expect(headerButton(page, 'Not hired'), `${stage}: one "Not hired" button in the header`).toHaveCount(1);
      await headerButton(page, 'Not hired').click();
      const d = dialogOf(page, NAME(stage).split(' ')[0]!);
      await expect(d, `${stage}: the dialog is headed "{first name} not hired"`).toBeVisible();
      await expect(d.getByText(WAITING, { exact: true }), `${stage}: the dialog carries the waiting line`).toBeVisible();
      await expect(recordButton(d), `${stage}: "Record not hired" is enabled with no reason chosen`).toBeEnabled();
      await d.getByRole('button', { name: DW.cancel, exact: true }).click();
      await expect(d, `${stage}: Cancel closes it`).toHaveCount(0);
    }
  });

  test('AC-11 Pressing "Record not hired" sends exactly one POST .../not-hired/confirm with {} and no POST .../not-hired; on 200 the dialog closes and the record is read again and shows Not hired; nothing else is written', async ({ page, signIn, mgr, decide, confirmFake }) => {
    seed(mgr!);
    await asManager({ page, signIn });
    for (const stage of OPEN_STAGES) {
      const id = ID(stage.toLowerCase());
      await openRec(page, id);
      await expect.poll(async () => (await readHeader(page)).lozenge?.words).toBe(WAITING);
      const readsBefore = mgrCall(mgr!, id);
      const callsBefore = confirmFake!.calls.length;
      await headerButton(page, 'Not hired').click();
      const d = dialogOf(page, NAME(stage).split(' ')[0]!);
      await recordButton(d).click();
      await expect(d, `${stage}: the dialog closes on 200`).toHaveCount(0);
      await expect.poll(async () => (await readHeader(page)).lozenge?.words, { message: `${stage}: the record shows Not hired` }).toBe('Not hired');
      const sent = confirmFake!.calls.slice(callsBefore);
      expect(sent.map((c) => `${c.method} ${c.path.replace(/^.*\/v1\//, '/v1/')} ${c.status}`), `${stage}: exactly one confirm, answered 200`).toEqual([`POST /v1/candidates/${id}/not-hired/confirm 200`]);
      expect(sent[0]!.body, `${stage}: the confirm carries {}`).toEqual({});
      expect(sent[0]!.idempotencyKey === null || typeof sent[0]!.idempotencyKey === 'string', `${stage}: nothing odd in the headers`).toBe(true);
      expect(decide!.posts.filter((c) => c.path.includes(id)), `${stage}: no POST .../not-hired`).toEqual([]);
      expect(mgrCall(mgr!, id) - readsBefore, `${stage}: the record was read again`).toBeGreaterThanOrEqual(1);
      await expect(headerButton(page, 'Not hired'), `${stage}: no Not hired button on a Not hired record`).toHaveCount(0);
      await expect(recMain(page).getByText(ANY_MUST), `${stage}: no waiting line`).toHaveCount(0);
    }
    expect(decide!.writes.filter((c) => !/not-hired\/confirm$/.test(c.path)), 'no other write was sent').toEqual([]);
    expect(confirmFake!.cancels(), 'no cancel was sent').toEqual([]);
  });
});

test.describe('NH-297 · AC-12 Refusals and the cases with no button', () => {
  test.beforeEach(noBackendOnly);

  test('AC-12 The confirm answered 403: the dialog stays, shows the save-failure line, the record still shows the waiting line; nothing else changes', async ({ page, signIn, mgr, decide, confirmFake }) => {
    seed(mgr!);
    await asManager({ page, signIn });
    const id = ID('interview');
    await openRec(page, id);
    await expect.poll(async () => (await readHeader(page)).lozenge?.words).toBe(WAITING);
    confirmFake!.refuseNext(403, { error: 'Forbidden', code: 'NOT_AWAITED' });
    await headerButton(page, 'Not hired').click();
    const d = dialogOf(page, 'Nomalanga');
    await recordButton(d).click();
    await expect(d.getByText(RW.saveFail, { exact: true }), 'the save-failure line shows in the dialog').toBeVisible();
    await expect(d, 'the dialog stays').toBeVisible();
    expect(confirmFake!.confirms().map((c) => c.status), 'one confirm, refused').toEqual([403]);
    await d.getByRole('button', { name: DW.cancel, exact: true }).click();
    await expect.poll(async () => (await readHeader(page)).lozenge?.words, { message: 'the record still shows the waiting line' }).toBe(WAITING);
    await expect(headerButton(page, 'Not hired'), 'the button is still there').toHaveCount(1);
    expect(decide!.writes.filter((c) => !/not-hired\/confirm$/.test(c.path)), 'no other write').toEqual([]);
  });

  test('AC-12 No "Not hired" for the manager when the decision waits for HR, when they may not decide, and on a Hired or Not hired record that carries a stale waiting decision (no waiting line there either)', async ({ page, signIn, mgr, decide, confirmFake }) => {
    seed(mgr!);
    await asManager({ page, signIn });
    const cases: Array<[string, string, string | null]> = [
      ['waits for HR (may decide)', ID('hr'), PW.hr],
      ['waits for the manager but the manager may not decide (the line shows as today)', ID('nodecide'), WAITING],
      ['Hired with a stale waiting decision', ID('hired'), null],
      ['Not hired with a stale waiting decision', ID('closed'), null],
    ];
    for (const [label, id, line] of cases) {
      await openRec(page, id);
      await expect(personHeader(page), `${label}: the record is open`).toBeVisible();
      await expect(headerButton(page, 'Not hired'), `${label}: no "Not hired" button`).toHaveCount(0);
      await expect(pageButton(page, 'Not hired'), `${label}: no "Not hired" button or link on the page`).toHaveCount(0);
      const h = await readHeader(page);
      if (line) expect(h.lozenge?.words, `${label}: the waiting line shows`).toBe(line);
      else expect(await recMain(page).innerText(), `${label}: no waiting line`).not.toMatch(ANY_MUST);
    }
    expect(decide!.writes, 'nothing was sent').toEqual([]);
    expect(confirmFake!.calls, 'no confirm or cancel was sent').toEqual([]);
  });

  test('AC-12 With the decision waiting for the manager, Decide (Move to Offer is a choice) still offers no Not hired; no POST .../not-hired is ever sent', async ({ page, signIn, mgr, decide, confirmFake }) => {
    seed(mgr!);
    await asManager({ page, signIn });
    const id = ID('interview');
    await openRec(page, id);
    await expect.poll(async () => (await readHeader(page)).lozenge?.words).toBe(WAITING);
    await expect(personHeader(page).getByRole('button', { name: DW.decide, exact: true }), 'Decide shows (Move to Offer is a choice)').toBeVisible();
    const d = await pressDecide(page, 'Nomalanga Kunene');
    await quiet(page);
    expect((await readChoices(d, 'Nomalanga Kunene')).map((c) => c.label), 'Decide holds Move to Offer only').toEqual([DW.move]);
    await expect(choice(d, DW.notHired), 'no Not hired choice in Decide').toHaveCount(0);
    await expect(d.getByRole('radio', { name: /Not hired/ }), 'nor under another name').toHaveCount(0);
    expect(anyDecide(page)).toBeTruthy();
    expect(decide!.posts, 'no POST .../not-hired').toEqual([]);
    expect(confirmFake!.calls, 'no confirm either').toEqual([]);
  });
});

test.describe('NH-297 · AC-13 Phone', () => {
  test.beforeEach(noBackendOnly);

  test('AC-13 At 390 wide, as the manager on a decision that waits for them: the waiting line and the "Not hired" button are visible and inside the screen, not under the top bar; the dialog\'s "Record not hired" and "Cancel" are visible without sideways scrolling', async ({ page, signIn, mgr }) => {
    test.skip(!isPhone(), 'Phone only: the criterion is the 390 wide screen');
    seed(mgr!);
    await asManager({ page, signIn });
    await openRec(page, ID('applied'));
    await expect.poll(async () => (await readHeader(page)).lozenge?.words).toBe(WAITING);
    expect(await onScreenProblems(page, [['the waiting line', 'main .pp-person-header .pp-lozenge'], ['the Not hired button', 'main .pp-person-header button']])).toEqual([]);
    await headerButton(page, 'Not hired').click();
    const d = dialogOf(page, 'Anele');
    await expect(recordButton(d)).toBeVisible();
    expect(await onScreenProblems(page, [
      ['Record not hired', '[role="dialog"] button.pp-button--primary'],
      ['Cancel', '[role="dialog"] pp-modal-footer button:not(.pp-button--primary), [role="dialog"] .pp-modal__footer button:not(.pp-button--primary)'],
    ])).toEqual([]);
  });
});

// ================================================================ the Recruiter's record (REC-UI-02 step 6's fake, as it is)
type RFx = { page: Page; signIn: SignInPage; cognito: Parameters<typeof enter>[2]; modules: Parameters<typeof enter>[3]; hire: HireFake | null; record: RecordFake | null };
recordTest.describe('NH-297 · AC-12 A Recruiter gets no "Not hired" on any waiting decision', () => {
  recordTest.beforeEach(noBackendOnly);

  recordTest('AC-12 A decision that waits for the hiring manager, and one that waits for HR: the Recruiter\'s record shows the waiting line and no "Not hired" anywhere (as today)', async ({ page, signIn, cognito, modules, hire, record }) => {
    const fx: RFx = { page, signIn, cognito, modules, hire, record };
    const cand = (id: string): Cand => hire!.world.cands.find((c) => c.id === id)!;
    waitOn(cand('cand-tendai'), { kind: 'HIRING_MANAGER', personId: 'hm-sipho' });
    waitOn(cand('cand-amahle'), { kind: 'HR' });
    await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, WHO.recruiterA);
    for (const [id, words] of [['cand-tendai', WAITING], ['cand-amahle', PW.hr]] as const) {
      await openRecord(page, id);
      await quiet(page);
      await expect.poll(async () => headerLozenge(page).innerText(), { message: `${id}: the waiting line` }).toContain(words);
      await expect(pageButton(page, RW.notHired), `${id}: no Not hired button`).toHaveCount(0);
      await expect(anyNotHired(page), `${id}: nothing named Not hired anywhere`).toHaveCount(0);
    }
    expect(hire!.to('POST', /\/not-hired/).length, 'no Not hired request was sent').toBe(0);
  });
});
