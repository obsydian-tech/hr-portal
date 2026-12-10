import type { Locator, Page } from '@playwright/test';
import { forgetSignIn } from './support/sign-in-again';
import { COMPANY_ID, companyIdIn, quiet, watchErrors } from './support/rec-ui/harness';
import { RW, personHeader } from './support/rec-ui-02/record';
import { interviewsDrawn } from './support/int-ui/interviews';
import { SW, entry, newVote } from './support/int-ui/summary';
import { chosenStage, dialog as moveDialog, moveButton, reason } from './support/ang-01/gallery';
import {
  BAD, DW, addressOf, anyDecide, cancelOf, choice, confirmOf, decideButton, decideLink, decideOf, drawerOf, lineOf, phoneTitle, pressDecide, readChoices, requiredLine, titleOf, wordsOf,
} from './support/int-ui/decide';
import { CAND, DAY, MGR, MW, enterAs, isPhone, noBackendOnly, seedWorld, type ManagerFake } from './support/nh-301-b/world';
import { expect, test } from './support/nh-310/decide';

/**
 * NH-310 · Decide for the hiring manager (INT-UI-06.2; Jira NH-310, amber, standard lane; lock acceptance-lock/nh-310).
 * Spec: onboarding-cards/specs/NH-310.md (rules 1 to 7, AC-1 to AC-9, D-310.1 to .9), its check NH-310-spec-check.md (rounds 1 and 2).
 * Where the spec is silent, cards/nh-310.md says what these tests take (T-310.1 up).
 *
 * The world is NH-301 step B's (support/nh-301-b/world.ts, imported, not changed): Sipho Ndlovu (MGR.a) hires for Fleet controller and
 * Warehouse supervisor; Bongani (decide, not move) and Tendai (move and decide) wait for his decision; Farai (MGR.other) has Karabo and
 * Vusi, on whose panel Sipho sits; Lindiwe (MGR.b) is company B's manager. Four more of Sipho's candidates are added below for rule 1's
 * edges. The move, the Not hired and the scores read of a manager are answered by support/nh-310/decide.ts. The Decide helpers and words
 * are INT-UI-06's (support/int-ui/decide.ts, imported, not changed).
 *
 * Every test runs at 1280 and 390 wide unless it says why not. AC-9 runs at 390 only. No dev test (D-310.6). Planned green before the
 * build (they guard against a page that does too much, so they pass on develop where no manager sees Decide): AC-1 "no Decide", AC-4
 * "decide=1 opens nothing" and AC-8's second test (another manager's candidate). AC-8's first test is red on develop only at its last step
 * (B's own Decide). Every other test fails on develop. No test calls Bedrock or any paid AI.
 */

const main = (page: Page): Locator => page.locator('main');
const HIRE_MINE = /\/hire\/mine(\?.*)?$/;
const NAMES = { bongani: 'Bongani Mthembu', tendai: 'Tendai Ncube', zanele: 'Zanele Pillay', pule: 'Pule Maseko', kagiso: 'Kagiso Molefe', dineo: 'Dineo Kruger', vusi: 'Vusi Naidoo', karabo: 'Karabo Jacobs' } as const;
const ROLES = { fleet: 'Fleet controller', warehouse: 'Warehouse supervisor' } as const;

/** T-310.1: four more of Sipho's candidates, for the edges of rule 1 and rule 2. */
const MORE = {
  /** At Interview, may move and decide, but a required interview is missing: Move to Offer is disabled (W-9d). */
  naledi: { id: 'cand-n-naledi', name: 'Naledi Mokoena' },
  /** May move, may not decide (the move decider allows him, the decision decider is HR_ONLY): no Decide (rule 1), not on Decisions. */
  themba: { id: 'cand-n-themba', name: 'Themba Nkosi' },
  /** May move and decide, a Not hired waits: Decide holds Move to Offer only (D-310.8). */
  sizwe: { id: 'cand-n-sizwe', name: 'Sizwe Khumalo' },
} as const;
function seed(mgr: ManagerFake): void {
  seedWorld(mgr);
  const A = MGR.a.email;
  const at = (n: number) => new Date(mgr.now + n * DAY).toISOString();
  mgr.add('A', { id: MORE.naledi.id, name: MORE.naledi.name, stage: 'INTERVIEW', role_id: 'role-m-warehouse', interviews_done: 1, interviews_required: 2 },
    { hm: A, can_move: true, can_decide: true, interviews: [{ id: 'iv-naledi-1', type: 'TECHNICAL', status: 'COMPLETED', at: at(-5) }] });
  mgr.add('A', { id: MORE.themba.id, name: MORE.themba.name, stage: 'INTERVIEW', role_id: 'role-m-fleet', interviews_done: 2, interviews_required: 2 },
    { hm: A, decider: 'HR_ONLY', can_move: true, can_decide: false, interviews: [{ id: 'iv-themba-1', type: 'TECHNICAL', status: 'COMPLETED', at: at(-4) }] });
  mgr.add('A', { id: MORE.sizwe.id, name: MORE.sizwe.name, stage: 'INTERVIEW', role_id: 'role-m-fleet', interviews_done: 2, interviews_required: 2, pending: { by: 'x', reason: 'WITHDREW', awaiting: { kind: 'HR' } } },
    { hm: A, can_move: true, can_decide: true });
}
const TENDAI_ENTRY = () => entry('iv-tendai-1', [['technical', 'Technical', 3.5], ['communication', 'Communication', 4]], 3.8, false, [newVote('YES'), newVote('YES')]);

type Fx = { page: Page; signIn: Parameters<typeof enterAs>[1] };
async function asManager(fx: Fx, who = MGR.a): Promise<void> {
  await enterAs(fx.page, fx.signIn, who, HIRE_MINE);
  await quiet(fx.page);
}
async function openRec(page: Page, id: string, query = ''): Promise<void> {
  await page.goto(`/hire/mine/candidates/${id}${query}`);
  await expect(personHeader(page).or(main(page).getByText(MW.notFound, { exact: true })).or(anyDecide(page)).first()).toBeVisible();
  await quiet(page);
}
const has = (page: Page, name: string | RegExp): Locator => main(page).getByRole('button', { name }).or(main(page).getByRole('link', { name }));
/** The HR-only controls (NH-301 B10b) stay absent for a manager in every case (AC-1). */
async function noHrOnly(page: Page, why: string): Promise<void> {
  for (const n of [/Schedule/, /Make an offer/, /Open in Onboarding/, /Book another interview/]) await expect(has(page, n), `${why}: no ${n}`).toHaveCount(0);
  await expect(main(page).getByRole('tab', { name: 'Offer' }), `${why}: no Offer tab`).toHaveCount(0);
}
async function headerButtons(page: Page): Promise<Array<{ name: string; primary: boolean }>> {
  return personHeader(page).first().evaluate((el) => [...el.querySelectorAll('button, a[href]')].map((b) => ({
    name: (b.getAttribute('aria-label') ?? b.textContent ?? '').replace(/\s+/g, ' ').trim(), primary: b.classList.contains('pp-button--primary'),
  })));
}
/** Decide is closed: no drawer, no Decide page, at most the tab's own "Panel scores" block in main. */
async function closed(page: Page, where: string): Promise<void> {
  await expect(anyDecide(page), `${where}: Decide is closed`).toHaveCount(0);
  await expect(main(page).locator('pp-drawer, .pp-drawer'), `${where}: no pp-drawer in main`).toHaveCount(0);
  expect(await page.getByRole('group', { name: SW.heading, exact: true }).count(), `${where}: no second "Panel scores" block`).toBeLessThanOrEqual(1);
}
const recordReads = (mgr: ManagerFake, id: string): number => mgr.to('GET', new RegExp(`/v1/candidates/${id}$`)).length;
const decideOpen = (page: Page, name: string): Locator => (isPhone() ? phoneTitle(page, name) : drawerOf(page, name));

/** Every request the browser sends to the API (not the preflight), with what a company id could hide in. */
function apiLog(page: Page): Array<{ method: string; url: string; headers: Record<string, string>; body: string }> {
  const out: Array<{ method: string; url: string; headers: Record<string, string>; body: string }> = [];
  page.on('request', (r) => { if (/\/v1\//.test(new URL(r.url()).pathname) && r.method() !== 'OPTIONS') out.push({ method: r.method(), url: r.url(), headers: r.headers(), body: r.postData() ?? '' }); });
  return out;
}
function companyIn(r: { url: string; headers: Record<string, string>; body: string }): string[] {
  const found: string[] = [];
  const headers = { ...r.headers }; delete headers['authorization'];
  const text = `${r.url}\n${JSON.stringify(headers)}\n${r.body}`;
  for (const id of Object.values(COMPANY_ID)) if (text.includes(id)) found.push(id);
  if (/[?&](company|company_id|companyId|tenant|tenant_id|tenantId)=/i.test(r.url)) found.push('a company key in the query');
  if (/"(company|company_id|companyId|tenant|tenant_id|tenantId)"\s*:/i.test(r.body)) found.push('a company key in the body');
  if (Object.keys(headers).some((h) => /^(x-)?(company|tenant)/i.test(h))) found.push('a company header');
  return found;
}

// ================================================================ AC-1 Decide on the record
test.describe('NH-310 · AC-1 Decide on the record', () => {
  test.beforeEach(noBackendOnly);

  test('AC-1 Tendai (may move and decide): Decide shows in the header as its one primary button, after Not hired and Move, and Move is default; the HR-only controls stay absent on the Overview and the Interviews tab', async ({ page, signIn, mgr }) => {
    seed(mgr!);
    await asManager({ page, signIn });
    await openRec(page, CAND.tendai);
    await expect(decideButton(page)).toBeVisible();
    expect((await headerButtons(page)).filter((b) => ['Not hired', 'Move', DW.decide].includes(b.name)), 'Not hired, Move (default), Decide (primary)').toEqual([
      { name: 'Not hired', primary: false }, { name: 'Move', primary: false }, { name: DW.decide, primary: true }]);
    expect((await headerButtons(page)).filter((b) => b.primary).map((b) => b.name), 'Decide is the header\'s one primary button').toEqual([DW.decide]);
    await noHrOnly(page, 'Tendai Overview');
    await main(page).getByRole('tab', { name: 'Interviews' }).click();
    await interviewsDrawn(page);
    await expect(decideButton(page)).toBeVisible();
    await noHrOnly(page, 'Tendai Interviews tab');
  });

  test('AC-1 Bongani (may decide, not move) and Sizwe (may move and decide, a Not hired waits): Decide shows, primary; Bongani has Not hired and no Move', async ({ page, signIn, mgr }) => {
    seed(mgr!);
    await asManager({ page, signIn });
    await openRec(page, CAND.bongani);
    await expect(decideButton(page)).toBeVisible();
    await expect(has(page, 'Move')).toHaveCount(0);
    expect((await headerButtons(page)).filter((b) => b.primary).map((b) => b.name), 'Bongani: Decide is primary').toEqual([DW.decide]);
    await noHrOnly(page, 'Bongani');
    await openRec(page, MORE.sizwe.id);
    await expect(decideButton(page), 'Sizwe: Decide shows (Move to Offer is a choice) though a Not hired waits').toBeVisible();
    await noHrOnly(page, 'Sizwe');
  });

  test('AC-1 (green before the build by design) No Decide for: Zanele (can_decide, no move, a Not hired waits: no choice), Themba (may move, may not decide), Pule (no flags), Kagiso (Offer), Dineo (Hired), Vusi (panel seat only); the HR-only controls stay absent', async ({ page, signIn, mgr }) => {
    seed(mgr!);
    await asManager({ page, signIn });
    for (const [who, id] of [['Zanele', CAND.zanele], ['Themba', MORE.themba.id], ['Pule', CAND.pule], ['Kagiso', CAND.kagiso], ['Dineo', CAND.dineo], ['Vusi', CAND.vusi]] as const) {
      await openRec(page, id);
      await expect(personHeader(page), `${who}: the record is open`).toBeVisible();
      await expect(has(page, /^Decide/), `${who}: no Decide`).toHaveCount(0);
      await noHrOnly(page, who);
      if (who === 'Themba') await expect(has(page, 'Move'), 'Themba: Move shows (can_move), so a Decide gated on Move alone would show').toBeVisible();
      await main(page).getByRole('tab', { name: 'Interviews' }).click();
      await quiet(page);
      await expect(has(page, /^Decide/), `${who} Interviews tab: no Decide`).toHaveCount(0);
    }
  });
});

// ================================================================ AC-2 The choices
test.describe('NH-310 · AC-2 The choices', () => {
  test.beforeEach(noBackendOnly);

  test('AC-2 Tendai: Move to Offer then Not hired, in kit order, none checked, both enabled; never "Book another interview", with the interviews read answered; the confirm reads "Decide" and is disabled', async ({ page, signIn, mgr }) => {
    seed(mgr!);
    await asManager({ page, signIn });
    await openRec(page, CAND.tendai, '?tab=interviews');
    await interviewsDrawn(page);
    const d = await pressDecide(page, NAMES.tendai);
    await quiet(page);
    expect(await readChoices(d, NAMES.tendai)).toEqual([
      { label: DW.move, description: '', checked: false, disabled: false },
      { label: DW.notHired, description: '', checked: false, disabled: false },
    ]);
    await expect(choice(d, DW.book), 'no Book another interview for a manager').toHaveCount(0);
    await expect(page.getByText(DW.book), 'the words are nowhere on the page').toHaveCount(0);
    await expect(confirmOf(d)).toHaveText(DW.decide);
    await expect(confirmOf(d)).toBeDisabled();
  });

  test('AC-2 Bongani (no move): Not hired only; Sizwe (a Not hired waits): Move to Offer only; Naledi (a required interview missing): Move to Offer disabled with W-9d, Not hired enabled', async ({ page, signIn, mgr }) => {
    seed(mgr!);
    await asManager({ page, signIn });
    await openRec(page, CAND.bongani);
    let d = await pressDecide(page, NAMES.bongani);
    await quiet(page);
    expect(await readChoices(d, NAMES.bongani), 'Bongani').toEqual([{ label: DW.notHired, description: '', checked: false, disabled: false }]);
    await cancelOf(d).click();
    await openRec(page, MORE.sizwe.id);
    d = await pressDecide(page, MORE.sizwe.name);
    await quiet(page);
    expect(await readChoices(d, MORE.sizwe.name), 'Sizwe').toEqual([{ label: DW.move, description: '', checked: false, disabled: false }]);
    await cancelOf(d).click();
    await openRec(page, MORE.naledi.id);
    d = await pressDecide(page, MORE.naledi.name);
    await quiet(page);
    expect(await readChoices(d, MORE.naledi.name), 'Naledi').toEqual([
      { label: DW.move, description: DW.blocked, checked: false, disabled: true },
      { label: DW.notHired, description: '', checked: false, disabled: false },
    ]);
  });
  // A Recruiter's Decide is unchanged (D-310.4, AC-2 last sentence): int-ui-06.spec.ts proves it (its AC-3 expects the three choices); it is
  // run unedited on the throwaway build (T-310.3). This world serves no Recruiter record.
});

// ================================================================ AC-3 What a choice does
test.describe('NH-310 · AC-3 What a choice does', () => {
  test.beforeEach(noBackendOnly);

  test('AC-3 Move to Offer: the Move dialog with Offer chosen and an empty reason, nothing sent before its Move; then one PUT { to: OFFER, reason } with one Idempotency-Key and no company, the record read again, and Decide gone', async ({ page, signIn, mgr, decide }) => {
    seed(mgr!);
    await asManager({ page, signIn });
    await openRec(page, CAND.tendai);
    const d = await pressDecide(page, NAMES.tendai);
    await choice(d, DW.move).check();
    await expect(confirmOf(d)).toHaveText(DW.move);
    await confirmOf(d).click();
    const m = moveDialog(page, NAMES.tendai);
    await expect(m).toBeVisible();
    await closed(page, 'after confirm');
    expect(await chosenStage(m), 'Offer is chosen').toBe('Offer');
    await expect(reason(m), 'the reason is empty').toHaveValue('');
    await quiet(page);
    expect(decide!.puts, 'nothing sent before the Move dialog\'s Move').toHaveLength(0);
    await reason(m).fill('Panel agreed');
    const before = recordReads(mgr!, CAND.tendai);
    await moveButton(m).click();
    await expect.poll(() => decide!.puts.length).toBe(1);
    await quiet(page);
    const put = decide!.puts;
    expect(put, 'exactly one PUT').toHaveLength(1);
    expect(put[0]!.path).toMatch(/\/v1\/candidates\/cand-m-tendai\/stage$/);
    expect(put[0]!.body).toEqual({ to: 'OFFER', reason: 'Panel agreed' });
    expect(put[0]!.idempotencyKey).toMatch(/^[\w-]{8,}$/);
    expect(put[0]!.status, 'the move was accepted').toBe(200);
    expect(companyIdIn(put[0]!)).toEqual([]);
    await expect.poll(() => recordReads(mgr!, CAND.tendai) - before, { message: 'the record is read once more' }).toBe(1);
    await expect(decideButton(page), 'Decide is gone at Offer').toHaveCount(0);
    await expect(page.getByText(RW.saveFail, { exact: true })).toHaveCount(0);
  });

  test('AC-3 Not hired: the existing Not hired dialog, nothing sent before it records; then one POST with the reason only', async ({ page, signIn, mgr, decide }) => {
    seed(mgr!);
    await asManager({ page, signIn });
    await openRec(page, CAND.bongani);
    const d = await pressDecide(page, NAMES.bongani);
    await choice(d, DW.notHired).check();
    await expect(confirmOf(d)).toHaveText(DW.notHired);
    await confirmOf(d).click();
    const nh = page.getByRole('dialog', { name: 'Bongani not hired', exact: true });
    await expect(nh).toBeVisible();
    await expect(anyDecide(page)).toHaveCount(0);
    await quiet(page);
    expect(decide!.writes, 'nothing sent by itself').toHaveLength(0);
    await nh.getByRole('radio', { name: 'Salary did not match', exact: true }).check();
    await nh.getByRole('button', { name: 'Record not hired', exact: true }).click();
    await expect.poll(() => decide!.posts.length).toBe(1);
    expect(decide!.posts[0]!.body).toEqual({ reason: 'SALARY_MISMATCH' });
    expect(decide!.posts[0]!.status).toBe(200);
    expect(decide!.puts).toHaveLength(0);
  });

  test('AC-3 Cancel (and Escape on the desktop drawer) close Decide with nothing sent, remove decide from the address and put focus back on Decide', async ({ page, signIn, mgr, decide }) => {
    seed(mgr!);
    await asManager({ page, signIn });
    await openRec(page, CAND.tendai);
    for (const how of isPhone() ? ['Cancel'] as const : ['Cancel', 'Escape'] as const) {
      const d = await pressDecide(page, NAMES.tendai);
      await choice(d, DW.move).check();
      if (how === 'Cancel') await cancelOf(d).click(); else await page.keyboard.press('Escape');
      await closed(page, how);
      await expect.poll(async () => (await addressOf(page)).has('decide'), { message: `${how}: decide is removed` }).toBe(false);
      await expect(decideButton(page), `${how}: focus is back on Decide`).toBeFocused();
    }
    await quiet(page);
    expect(decide!.writes, 'nothing sent').toHaveLength(0);
    await expect(page.getByRole('dialog', { name: /^Move |not hired$/ })).toHaveCount(0);
  });

  test('AC-3 A move from Decide answered 403: the save-failure line, the record read again, and with the record then saying can_decide false, Decide is gone', async ({ page, signIn, mgr, decide }) => {
    seed(mgr!);
    await asManager({ page, signIn });
    await openRec(page, CAND.tendai);
    decide!.next(403, { error: 'Forbidden', code: 'FORBIDDEN' }, () => { mgr!.extra.get(CAND.tendai)!.can_decide = false; });
    const d = await pressDecide(page, NAMES.tendai);
    await choice(d, DW.move).check();
    await confirmOf(d).click();
    const m = moveDialog(page, NAMES.tendai);
    await reason(m).fill('Panel agreed');
    const before = recordReads(mgr!, CAND.tendai);
    await moveButton(m).click();
    await expect(page.getByText(RW.saveFail, { exact: true }).filter({ visible: true }).first()).toBeVisible();
    await expect.poll(() => recordReads(mgr!, CAND.tendai) - before, { message: 'the record is read again' }).toBe(1);
    await expect(decideButton(page), 'Decide follows the new can_decide').toHaveCount(0);
    await expect(main(page).locator('.pp-section-message--danger').filter({ hasText: DW.blocked })).toHaveCount(0);
    expect(decide!.puts).toHaveLength(1);
  });

  test('AC-3 A move from Decide answered 409 INTERVIEWS_INCOMPLETE shows W-9d as a danger message; a second move from Decide carries a new request key and goes through', async ({ page, signIn, mgr, decide }) => {
    seed(mgr!);
    await asManager({ page, signIn });
    await openRec(page, CAND.tendai);
    decide!.next(409, { error: 'Interviews incomplete', code: 'INTERVIEWS_INCOMPLETE' });
    let d = await pressDecide(page, NAMES.tendai);
    await choice(d, DW.move).check();
    await confirmOf(d).click();
    let m = moveDialog(page, NAMES.tendai);
    await reason(m).fill('Panel agreed');
    await moveButton(m).click();
    await expect(main(page).locator('.pp-section-message--danger').filter({ hasText: DW.blocked }), 'W-9d as a danger message').toBeVisible();
    await expect(page.getByText(RW.saveFail, { exact: true }).filter({ visible: true }), 'no save-failure line').toHaveCount(0);
    await quiet(page);
    d = await pressDecide(page, NAMES.tendai);
    await choice(d, DW.move).check();
    await confirmOf(d).click();
    m = moveDialog(page, NAMES.tendai);
    await reason(m).fill('Panel agreed');
    await moveButton(m).click();
    await expect.poll(() => decide!.puts.length).toBe(2);
    const [a, b] = decide!.puts;
    expect(a!.idempotencyKey && b!.idempotencyKey && a!.idempotencyKey !== b!.idempotencyKey, 'one key per move').toBe(true);
    expect(b!.status, 'the second move went through').toBe(200);
    await expect(decideButton(page), 'Decide is gone at Offer').toHaveCount(0);
  });
});

// ================================================================ AC-4 The address
test.describe('NH-310 · AC-4 The address', () => {
  test.beforeEach(noBackendOnly);

  test('AC-4 /hire/mine/candidates/{Tendai}?tab=interviews&decide=1 opens Decide once the record and the interviews read are in; the address keeps decide=1', async ({ page, signIn, mgr }) => {
    seed(mgr!);
    await asManager({ page, signIn });
    await page.goto(`/hire/mine/candidates/${CAND.tendai}?tab=interviews&decide=1`);
    await expect(decideOpen(page, NAMES.tendai)).toBeVisible();
    expect(recordReads(mgr!, CAND.tendai), 'the record was read').toBeGreaterThan(0);
    expect(mgr!.to('GET', /\/v1\/candidates\/cand-m-tendai\/interviews$/).length, 'the interviews read was in').toBeGreaterThan(0);
    expect((await addressOf(page)).get('decide')).toBe('1');
    expect((await addressOf(page)).get('tab')).toBe('interviews');
  });

  test('AC-4 (green before the build by design) decide=1 for Pule (no flags), Zanele (no choice) and Kagiso (Offer) opens nothing and is removed; decide=yes on Tendai is removed and ignored; closed, main holds no pp-drawer and no second "Panel scores" block', async ({ page, signIn, mgr }) => {
    seed(mgr!);
    await asManager({ page, signIn });
    for (const [who, id, q] of [['Pule', CAND.pule, 'decide=1'], ['Zanele', CAND.zanele, 'decide=1'], ['Kagiso', CAND.kagiso, 'decide=1'], ['Tendai', CAND.tendai, 'decide=yes']] as const) {
      await openRec(page, id, `?tab=interviews&${q}`);
      await expect(personHeader(page), `${who}: the record`).toBeVisible();
      await closed(page, who);
      await expect.poll(async () => (await addressOf(page)).has('decide'), { message: `${who}: decide is removed` }).toBe(false);
    }
  });
});

// ================================================================ AC-5 Decisions rows
const rowOf = (page: Page, name: string): Locator => main(page).getByRole('listitem', { name, exact: true });
const rowDecide = (page: Page, name: string): Locator => rowOf(page, name).getByRole('link', { name: DW.decide, exact: true });
async function openTab(page: Page, label: string): Promise<void> {
  await main(page).getByRole('tab', { name: new RegExp(`^${label}`) }).click();
  await quiet(page);
}

test.describe('NH-310 · AC-5 Decide on Decisions rows', () => {
  test.beforeEach(noBackendOnly);

  test('AC-5 One "Decide" per row (Bongani, Tendai): a link with the kit classes inside the row\'s actions and inside the row named by the candidate, to the record with Decide open', async ({ page, signIn, mgr }) => {
    seed(mgr!);
    await asManager({ page, signIn });
    await openTab(page, 'Decisions');
    for (const [name, id] of [[NAMES.bongani, CAND.bongani], [NAMES.tendai, CAND.tendai]] as const) {
      const l = rowDecide(page, name);
      await expect(l, `${name}: one Decide in the row`).toHaveCount(1);
      await expect(l).toBeVisible();
      await expect(l).toHaveAttribute('href', `/hire/mine/candidates/${id}?tab=interviews&decide=1`);
      const look = await l.evaluate((el) => ({ classes: [...el.classList].filter((c) => c.startsWith('pp-button')).sort(), inActions: !!el.closest('.pp-proposal__row-actions'), tag: el.tagName }));
      expect(look, `${name}: a default small pp-button link in the row's actions`).toEqual({ classes: ['pp-button', 'pp-button--default', 'pp-button--small'], inActions: true, tag: 'A' });
    }
    await expect(main(page).getByRole('link', { name: /Decide/ }), 'nothing else named Decide').toHaveCount(2);
    await expect(main(page).getByRole('button', { name: /Decide/ }), 'Decide is not a button (it opens a page)').toHaveCount(0);
  });

  test('AC-5 Pressing a row\'s Decide opens the record with Decide open and sends nothing beyond the record\'s reads; Back returns to Decisions; the name link opens the record without Decide and Back returns too', async ({ page, signIn, mgr, decide }) => {
    seed(mgr!);
    await asManager({ page, signIn });
    await openTab(page, 'Decisions');
    const before = mgr!.requests.length;
    await rowDecide(page, NAMES.tendai).click();
    await expect(page).toHaveURL(new RegExp(`/hire/mine/candidates/${CAND.tendai}\\?tab=interviews&decide=1$`));
    await expect(decideOpen(page, NAMES.tendai)).toBeVisible();
    await quiet(page);
    const sent = mgr!.requests.slice(before).map((c) => `${c.method} ${c.path.replace(/^.*\/v1\//, '/v1/')}`);
    expect(mgr!.requests.slice(before).filter((c) => /\/v1\/(candidates|feedback-due)$/.test(c.path)), 'pressing Decide reads no list again').toEqual([]);
    expect(sent.filter((s) => !s.startsWith('GET ')), 'no write').toEqual([]);
    expect(sent.filter((s) => !new RegExp(`^GET /v1/(candidates/${CAND.tendai}(/(interviews|events|scores))?|intelligence/tiles|roles/options|roles|offers)$`).test(s)), 'only the record\'s own reads').toEqual([]);
    expect(decide!.writes).toEqual([]);
    await page.goBack();
    await expect(page).toHaveURL(/\/hire\/mine\?tab=decisions$/);
    await expect(rowOf(page, NAMES.tendai)).toBeVisible();
    await rowOf(page, NAMES.bongani).getByRole('link', { name: NAMES.bongani, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/hire/mine/candidates/${CAND.bongani}(\\?|$)`));
    await expect(personHeader(page)).toBeVisible();
    await quiet(page);
    await expect(anyDecide(page), 'the name link opens the record without Decide').toHaveCount(0);
    await page.goBack();
    await expect(page).toHaveURL(/\/hire\/mine\?tab=decisions$/);
  });

  test('AC-5 No Decide on My tasks or My candidates rows; none on an empty Decisions tab ("No one yet")', async ({ page, signIn, mgr }) => {
    seed(mgr!);
    await asManager({ page, signIn });
    for (const t of ['My tasks', 'My candidates']) {
      await openTab(page, t);
      await expect(main(page).getByRole('link', { name: /Decide/ }).or(main(page).getByRole('button', { name: /Decide/ })), `${t}: no Decide`).toHaveCount(0);
    }
    await openTab(page, 'Decisions');
    await expect(main(page).getByRole('link', { name: /Decide/ })).toHaveCount(2);
    await forgetSignIn(page);
    await asManager({ page, signIn }, MGR.tick);
    await openTab(page, 'Decisions');
    await expect(main(page).getByText(MW.empty, { exact: true })).toBeVisible();
    await expect(main(page).getByRole('link', { name: /Decide/ }).or(main(page).getByRole('button', { name: /Decide/ })), 'empty tab: no Decide').toHaveCount(0);
  });
});

// ================================================================ AC-6 The link under the summary
test.describe('NH-310 · AC-6 The link under the summary', () => {
  test.beforeEach(noBackendOnly);

  test('AC-6 On Tendai\'s Interviews tab with the Done interview chosen, one "Decide" sits after the "Panel scores" block, outside its group, not primary, and opens Decide', async ({ page, signIn, mgr, decide }) => {
    seed(mgr!);
    decide!.scores(CAND.tendai, [TENDAI_ENTRY()]);
    await asManager({ page, signIn });
    await openRec(page, CAND.tendai, '?tab=interviews&interview=iv-tendai-1');
    await interviewsDrawn(page);
    await expect(main(page).getByRole('group', { name: SW.heading, exact: true }), 'the block is drawn').toBeVisible();
    await expect(decideLink(page), 'one Decide under the summary').toHaveCount(1);
    await expect(decideLink(page)).toBeVisible();
    const where = await decideLink(page).evaluate((el) => {
      const group = [...document.querySelectorAll('main [role="group"]')].find((g) => (document.getElementById(g.getAttribute('aria-labelledby') ?? '')?.textContent ?? '').trim() === 'Panel scores');
      return { inGroup: !!el.closest('[role="group"]'), follows: !!group && !!(group.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING), primary: el.classList.contains('pp-button--primary') };
    });
    expect(where, 'outside the group, after the block, not primary').toEqual({ inGroup: false, follows: true, primary: false });
    await decideLink(page).click();
    await expect(decideOpen(page, NAMES.tendai)).toBeVisible();
    expect((await addressOf(page)).get('decide')).toBe('1');
  });

  test('AC-6 No Decide under the summary on Vusi\'s (panel seat), Pule\'s (no flags), Themba\'s (may move, may not decide) or Zanele\'s (may decide, no choice: her block draws) Interviews tab', async ({ page, signIn, mgr, decide }) => {
    seed(mgr!);
    decide!.scores(CAND.pule, [TENDAI_ENTRY()]);
    decide!.scores(MORE.themba.id, [entry('iv-themba-1', [['technical', 'Technical', 3]], 3, false, [newVote('YES')])]);
    // Zanele may decide (so her block draws) but a Not hired waits and she may not move: no Decide, so no link under the block (D-310.8).
    mgr!.extra.get(CAND.zanele)!.interviews = [{ id: 'iv-zanele-1', type: 'TECHNICAL', status: 'COMPLETED', at: new Date(mgr!.now - 3 * DAY).toISOString() }];
    decide!.scores(CAND.zanele, [entry('iv-zanele-1', [['technical', 'Technical', 3]], 3, false, [newVote('YES')])]);
    await asManager({ page, signIn });
    for (const [who, id, q] of [['Vusi', CAND.vusi, '?tab=interviews&interview=iv-vusi-1'], ['Pule', CAND.pule, '?tab=interviews'], ['Themba', MORE.themba.id, '?tab=interviews&interview=iv-themba-1'], ['Zanele', CAND.zanele, '?tab=interviews&interview=iv-zanele-1']] as const) {
      await openRec(page, id, q);
      await interviewsDrawn(page);
      await quiet(page);
      if (who === 'Zanele') await expect(main(page).getByRole('group', { name: SW.heading, exact: true }), 'Zanele: her block is drawn').toBeVisible();
      await expect(decideLink(page), `${who}: no Decide under the summary`).toHaveCount(0);
      await expect(decideButton(page), `${who}: no header Decide`).toHaveCount(0);
    }
  });
});

// ================================================================ AC-7 Words
test.describe('NH-310 · AC-7 Words', () => {
  test.beforeEach(noBackendOnly);

  const allowed = (name: string, role: string) => (w: string): boolean =>
    [DW.decide, DW.move, DW.notHired, DW.cancel, DW.close, DW.blocked].includes(w as never) || w === titleOf(name) || w === lineOf(name, role)
    || (Object.values(SW) as string[]).includes(w) || ['Technical', 'Communication'].includes(w) || /^\d(\.\d)?$/.test(w) || /^\d\.\d out of 5$/.test(w)
    || /^(Technical|Communication) \d\.\d out of 5$/.test(w) || /^(\d+ (Strong yes|Yes|No|Strong no))( · \d+ (Strong yes|Yes|No|Strong no))*$/.test(w) || /^\d+ of \d+ required interviews done$/.test(w)
    || w === requiredLine(2, 2) || w === requiredLine(1, 2);
  const judge = (where: string, words: string[], ok: (w: string) => boolean) => {
    expect(words.length, `${where}: has words`).toBeGreaterThan(0);
    expect(words.filter((w) => !ok(w)), `${where}: only the table's words, names, roles and numbers`).toEqual([]);
    expect(words.filter((w) => BAD.test(w) || /Book another interview/.test(w)), `${where}: nothing broken, no Book another interview`).toEqual([]);
  };

  test('AC-7 Every visible string and accessible name in the manager\'s Decide (Tendai with the block, each choice picked; Bongani; Naledi blocked) and on the Decisions rows is from the Words table, a name, a role or a number', async ({ page, signIn, mgr, decide }) => {
    seed(mgr!);
    decide!.scores(CAND.tendai, [TENDAI_ENTRY()]);
    await asManager({ page, signIn });
    await openTab(page, 'Decisions');
    const rowWords = await wordsOf(main(page).getByRole('list', { name: 'Decisions' }));
    const rowOk = (w: string) => [NAMES.bongani, NAMES.tendai, ROLES.fleet, ROLES.warehouse, DW.decide, 'Decisions'].includes(w as never);
    judge('Decisions rows', rowWords, rowOk);
    expect(rowWords.filter((w) => w === DW.decide).length, 'the row Decide says "Decide"').toBeGreaterThan(0);
    await openRec(page, CAND.tendai, '?tab=interviews&interview=iv-tendai-1');
    await interviewsDrawn(page);
    let d = await pressDecide(page, NAMES.tendai);
    await quiet(page);
    judge('Tendai, nothing picked', await wordsOf(d), allowed(NAMES.tendai, ROLES.warehouse));
    for (const c of [DW.move, DW.notHired]) { await choice(d, c).check(); judge(`Tendai, ${c} picked`, await wordsOf(d), allowed(NAMES.tendai, ROLES.warehouse)); }
    await cancelOf(d).click();
    await openRec(page, CAND.bongani);
    d = await pressDecide(page, NAMES.bongani);
    await quiet(page);
    judge('Bongani', await wordsOf(d), allowed(NAMES.bongani, ROLES.fleet));
    await cancelOf(d).click();
    await openRec(page, MORE.naledi.id);
    d = await pressDecide(page, MORE.naledi.name);
    await quiet(page);
    judge('Naledi blocked', await wordsOf(d), allowed(MORE.naledi.name, ROLES.warehouse));
  });
});

// ================================================================ AC-8 Company B and other managers (safety)
test.describe('NH-310 · AC-8 Company B and other managers', () => {
  test.beforeEach(noBackendOnly);

  test('AC-8 Company B\'s manager opening company A\'s Tendai with ?tab=interviews&decide=1: not found, no Decide, no scores read, nothing of A on screen or in any request; then B\'s own Mandla with decide=1 opens Decide on Mandla; no request carries a company id', async ({ page, signIn, modules, mgr, decide }) => {
    seed(mgr!);
    modules!.answers.B = ['onboarding', 'recruitment'];
    decide!.scores(CAND.tendai, [TENDAI_ENTRY()]);
    const log = apiLog(page);
    const errors = watchErrors(page);
    await asManager({ page, signIn }, MGR.b);
    await openRec(page, CAND.tendai, '?tab=interviews&decide=1');
    await expect(main(page).getByText(MW.notFound, { exact: true })).toBeVisible();
    await quiet(page);
    await expect(anyDecide(page)).toHaveCount(0);
    await expect(page.locator('.pp-drawer')).toHaveCount(0);
    expect(decide!.scoreReads(CAND.tendai), 'no scores request').toEqual([]);
    expect(log.filter((r) => /\/scores$/.test(new URL(r.url).pathname)), 'no scores request at all').toEqual([]);
    const text = await page.locator('body').innerText();
    for (const a of [NAMES.tendai, 'Tendai', ROLES.warehouse, '3.8', '3.5']) expect(text, `nothing of A: ${a}`).not.toContain(a);
    expect(log.filter((r) => /\/v1\/candidates\/[^/]+\/(stage|not-hired)$/.test(new URL(r.url).pathname)), 'no write').toEqual([]);
    mgr!.extra.get(CAND.mandla)!.interviews = [{ id: 'iv-mandla-1', type: 'TECHNICAL', status: 'COMPLETED', at: new Date(mgr!.now - 3 * DAY).toISOString() }];
    decide!.scores(CAND.mandla, [entry('iv-mandla-1', [['technical', 'Technical', 4]], 4, false, [newVote('YES')])]);
    await openRec(page, CAND.mandla, '?tab=interviews&interview=iv-mandla-1&decide=1');
    await expect(decideOpen(page, 'Mandla Cele'), 'B\'s own Decide shows B\'s candidate').toBeVisible();
    await quiet(page);
    expect(decide!.scoreReads(CAND.mandla).length, 'B\'s own scores were read (so the company check below sees a scores read)').toBeGreaterThan(0);
    const after = await page.locator('body').innerText();
    for (const a of [NAMES.tendai, ROLES.warehouse]) expect(after, `B's Decide: nothing of A: ${a}`).not.toContain(a);
    expect(log.flatMap((r) => companyIn(r).map((f) => `${r.method} ${r.url}: ${f}`)), 'no company id in any request').toEqual([]);
    expect(errors.filter((e) => /pageerror/.test(e))).toEqual([]);
  });

  test('AC-8 (green before the build by design) Company A\'s manager opening another manager\'s candidate (Karabo, no panel seat) with decide=1: not found, no Decide, no scores read; Vusi (panel seat) with decide=1: the record, no Decide, and no write', async ({ page, signIn, mgr, decide }) => {
    seed(mgr!);
    decide!.scores(CAND.karabo, [TENDAI_ENTRY()]);
    const log = apiLog(page);
    await asManager({ page, signIn });
    await openRec(page, CAND.karabo, '?tab=interviews&decide=1');
    await expect(main(page).getByText(MW.notFound, { exact: true })).toBeVisible();
    await quiet(page);
    await expect(anyDecide(page)).toHaveCount(0);
    expect(decide!.scoreReads(CAND.karabo)).toEqual([]);
    expect(await page.locator('body').innerText()).not.toContain(NAMES.karabo);
    await openRec(page, CAND.vusi, '?tab=interviews&decide=1');
    await expect(personHeader(page)).toBeVisible();
    await closed(page, 'Vusi');
    await expect.poll(async () => (await addressOf(page)).has('decide')).toBe(false);
    expect(decide!.writes, 'no write').toEqual([]);
    expect(log.flatMap((r) => companyIn(r).map((f) => `${r.method} ${r.url}: ${f}`)), 'no company id in any request').toEqual([]);
  });
});

// ================================================================ AC-9 Phone
test.describe('NH-310 · AC-9 Phone', () => {
  test.beforeEach(noBackendOnly);

  test('AC-9 At 390 the Decisions row\'s Decide is visible and not under the top bar; the Decide page it opens has its h1, both choices, the confirm and Cancel visible, not under the top bar and not covered; nothing scrolls sideways', async ({ page, signIn, mgr }) => {
    test.skip(!isPhone(), 'Phone only (rule 7).');
    seed(mgr!);
    const errors = watchErrors(page);
    await asManager({ page, signIn });
    await openTab(page, 'Decisions');
    // T-310.10: the screen is the project's 390 wide, not innerWidth: a phone browser widens its layout to fit content that is too wide.
    const W = page.viewportSize()!.width;
    const unclipped = (l: Locator) => l.evaluate((el, W) => {
      const bar = document.querySelector('pp-top-navigation, .pp-top-navigation, header[role="banner"], .pp-app-shell__top');
      const top = bar ? bar.getBoundingClientRect().bottom : 0;
      const target = (el.tagName === 'INPUT' ? (document.querySelector(`label[for="${el.id}"]`) as HTMLElement | null) ?? el : el) as HTMLElement;
      const b = target.getBoundingClientRect();
      const hit = document.elementFromPoint(b.left + Math.min(b.width / 2, 20), b.top + b.height / 2);
      return { below: b.top >= top - 0.5, inside: b.right <= W + 0.5 && b.left >= -0.5, mine: !!hit && (hit === target || target.contains(hit) || hit.contains(target) || hit === el || (el as HTMLElement).contains(hit)) };
    }, W);
    const sideways = () => page.evaluate((W) => innerWidth <= W + 1 && document.documentElement.scrollWidth <= W + 1, W);
    for (const n of [NAMES.bongani, NAMES.tendai]) {
      const l = rowDecide(page, n);
      await l.scrollIntoViewIfNeeded();
      await expect(l).toBeVisible();
      expect(await unclipped(l), `${n}'s Decide: below the top bar, on screen, not covered`).toEqual({ below: true, inside: true, mine: true });
    }
    expect(await sideways(), 'Decisions: no sideways scroll').toBe(true);
    await rowDecide(page, NAMES.tendai).click();
    await expect(phoneTitle(page, NAMES.tendai)).toBeVisible();
    await quiet(page);
    const d = decideOf(page, NAMES.tendai);
    const items: Array<[string, Locator]> = [['h1', phoneTitle(page, NAMES.tendai)], [DW.move, choice(d, DW.move)], [DW.notHired, choice(d, DW.notHired)], ['confirm', confirmOf(d)], ['Cancel', cancelOf(d)]];
    for (const [what, l] of items) {
      await l.scrollIntoViewIfNeeded();
      await expect(l, what).toBeVisible();
      expect(await unclipped(l), `${what}: below the top bar, on screen, not covered`).toEqual({ below: true, inside: true, mine: true });
    }
    expect(await sideways(), 'the Decide page: no sideways scroll').toBe(true);
    const wide = await main(page).evaluate((m, W) => [...m.querySelectorAll('*')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.right > W + 1; }).map((e) => `${e.tagName.toLowerCase()}.${[...e.classList].join('.')}`).slice(0, 5), W);
    expect(wide, 'the Decide page: nothing in main reaches past the right edge').toEqual([]);
    expect(errors.filter((e) => /pageerror/.test(e))).toEqual([]);
  });
});
