import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { ON_DEV } from './support/fixtures';
import { COMPANY_ID, companyIdIn, drawsIcon, enter, quiet, type Call, type Who } from './support/rec-ui/harness';
import {
  B_FLAG, FLAGS, P, SIGNAL_WORDS, W as W5, expect, linePairs, main, norm, rows, ruleTile, seedTiles, test, whyDrawer, type FlagsFake, type Tile,
} from './support/rec-ui-05/flags-fake';

/**
 * NH-347 · Today's flags: "What it saw" for the two offer flags (U-13), and the More actions menu on each Today row with Acknowledge,
 * Snooze and Dismiss (U-14). Amber, standard lane. Lock acceptance-lock/nh-347, child locks rec-ui-05.4 and nh-345.1 in the same commit.
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-347.md rules 1 to 7, AC-1 to AC-14, D-347.1 to D-347.11 (spec check round 1 passed on
 * condition, its six fixes applied, round 2 passed). Notes: cards/nh-347.md.
 *
 * Screen tests (AC-1 to AC-13): the app against REC-UI-05's fakes (support/rec-ui-05/flags-fake.ts, used as it is: only its tiles and drafts
 * lists are set and its refuse/hold hooks used), at the harness's page time Thu 19 Nov 2026 10:00 in Johannesburg, at 1280 and 390 wide.
 * AC-14 runs on pepla-dev only, as two tests: the founding Recruiter's Acknowledge (main dev step), and company B's 404 (its title holds
 * "company B walk on pepla-dev", so it runs in the dev Company walk step as the walk company, which has Recruitment on).
 * No Dismiss or Snooze on pepla-dev (D-347.9). Nothing calls Bedrock or any paid AI.
 *
 * Pinned by the test writer where the spec leaves a choice (each is in cards/nh-347.md):
 *  - D-T-347.1 The More actions button is the last control of the row (after the Why link, the lozenge and Open), inside the row's
 *              pp-proposal__row-actions, named exactly "More actions", kit classes pp-button--subtle, pp-button--icon, pp-button--small, with
 *              the ellipsis icon and no visible text. The menu is role="menu" with role="menuitem" items whose text is only the item word.
 *  - D-T-347.2 "Focus on the card" (rule 3, the card stays for its Waiting for you link) is read as: the focused element is the My actions
 *              today card or inside it, and is not the body.
 *  - D-T-347.3 SAVE_FAIL "under the list" is a danger section message inside the My actions today card whose top is below the list's
 *              bottom, and the sentence is on the page exactly once.
 *  - D-T-347.4 AC-9's "Guest" has no login in the harness; the people checked are the approver, an employee, IT-only, the tick without HR,
 *              HR without the tick, an admin-only person and company B's Recruiter (Recruitment off).
 *  - D-T-347.5 AC-11 makes the three picks before it looks, so it is red before the build (the spec lists it as green before merge; a test
 *              that only looks at a page without the menu could never fail, standing line 2).
 *  - D-T-347.6 Tile ids in these tests are not of the server's "tile-{candidate}-{rule}" shape, so a page that builds the id itself instead of
 *              taking the tile's own id is caught (rule 3: "the tile's id from the caller's own tiles answer").
 */

const REPO = join(__dirname, '..', '..', '..');
const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
const phone = () => test.info().project.name === 'phone-390';
type Fx = { page: Page; signIn: Parameters<typeof enter>[1]; cognito: Parameters<typeof enter>[2]; modules: Parameters<typeof enter>[3]; hire: Parameters<typeof enter>[4]; flags: FlagsFake | null };

// ---------------------------------------------------------------- words (spec, Wording source; the kit's "More actions"; SAVE_FAIL)
const W = {
  more: 'More actions', acknowledge: 'Acknowledge', snooze: 'Snooze', dismiss: 'Dismiss',
  saveFail: 'Your change could not be saved. Try again.',
  why: 'Why Batsi flagged this', saw: 'What it saw', rule: 'Rule', settings: 'Settings version', version: (n: number) => `Settings version ${n}`,
  actions: 'My actions today', needYou: (n: number) => `${n} things need you`, viewAll: (n: number) => `View all ${n}`, waiting: 'Waiting for you',
};
const ITEMS = [W.acknowledge, W.snooze, W.dismiss];
const ITEMS_SLA = [W.acknowledge, W.snooze];
/** Words that may never show with this card (AC-13). */
const NEVER_347 = /\b(Masked|SLA|items require attention|Snoozed|Dismissed|Acknowledged)\b/;

// ---------------------------------------------------------------- people and tiles
/** A Recruiter who also holds the Approve offers tick (company A), as NH-345's tests use. */
const RECRUITER_APPROVER: Who = {
  ...P.recruiter, email: 'nomsa.mabena@sunbird-bakery.co.za', givenName: 'Nomsa', familyName: 'Mabena', full: 'Nomsa Mabena',
  groups: ['hr_staff', 'perm-recruitment', 'perm-approve-offers'],
};
const OFFER = 'RULE-OFFER-001', APPR = 'RULE-APPROVAL-001', SLA = 'RULE-SLA-001';
type Seen = Array<{ signal: string; value: unknown }>;
/** A rule tile of company A with its own id (D-T-347.6). */
function tile(id: string, cand: string, name: string | null, rule: string, title: string, stage: string, seen: Seen, extra: Partial<Tile> & Record<string, unknown> = {}): Tile {
  return { ...ruleTile('A', cand, name ?? 'x', rule, title, stage, seen), id, entityName: name, ...extra } as Tile;
}
const exp = (id: string, days: unknown, name: string | null = 'Kagiso Molefe', cand = 'cand-kagiso', extra = {}) =>
  tile(id, cand, name, OFFER, 'Offer expires Friday', 'OFFER', days === undefined ? [{ signal: 'CANDIDATE_STAGE', value: 'OFFER' }] : [{ signal: 'CANDIDATE_STAGE', value: 'OFFER' }, { signal: 'OFFER_DAYS_TO_EXPIRY', value: days }], extra);
const appr = (id: string, days: unknown, name: string | null = 'Dineo Kruger', cand = 'cand-w4', extra = {}) =>
  tile(id, cand, name, APPR, 'Offer approval waiting', 'OFFER', days === undefined ? [] : [{ signal: 'APPROVAL_STEP_AGE', value: days }], extra);
/** Simple flags for the menu tests: a missed interview row per name (Dismiss allowed), and one Over time row (no Dismiss). */
const missed = (id: string, name: string, cand = 'cand-w3') => tile(id, cand, name, 'RULE-MISSED-001', `Missed interview: ${name}`, 'INTERVIEW', [{ signal: 'INTERVIEW_MISSED', value: true }]);
const overTime = (id: string, name = 'Bongani Mthembu', cand = 'cand-bongani') => tile(id, cand, name, SLA, 'Over time in Interview', 'INTERVIEW', [{ signal: 'SLA_STATUS', value: 'BREACHED' }]);
const SEVEN = ['Lindo Mabaso', 'Sizwe Gumede', 'Nandi Khumalo', 'Themba Nkosi', 'Ayabonga Zulu', 'Busi Ngcobo', 'Kwame Mensah'];
const sevenTiles = () => SEVEN.map((n, i) => missed(`nh347-row-${i + 1}`, n));
const titleOf = (n: string) => `Missed interview: ${n}`;

// ---------------------------------------------------------------- page helpers
async function as(fx: Fx, who: Who = P.recruiter): Promise<void> {
  fx.flags?.assign(who);
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, who);
}
/** Today with these tiles; `all` presses "View all" when it is there. */
async function today(fx: Fx, list: Tile[], all = true): Promise<void> {
  fx.flags!.tiles = list;
  const { page } = fx;
  if (/\/hr$/.test(new URL(page.url()).pathname)) await page.goto('/start').catch(() => undefined);
  await page.goto('/hr');
  await expect(rows(page).first()).toBeVisible();
  await quiet(page);
  const more = main(page).getByRole('button', { name: /^View all \d+$/ });
  if (all && (await more.count())) { await more.first().click(); await quiet(page); }
}
const actionsCard = (page: Page): Locator => main(page).locator('.pp-card').filter({ has: page.getByRole('heading', { name: W.actions, exact: true }) });
const rowTitled = (page: Page, title: string): Locator => rows(page).filter({ has: page.locator('.pp-proposal__title', { hasText: new RegExp(`^\\s*${esc(title)}\\s*$`) }) });
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const moreOf = (row: Locator): Locator => row.getByRole('button', { name: W.more, exact: true });
const openMenu = (page: Page): Locator => page.getByRole('menu').filter({ visible: true });
async function menuOf(page: Page, row: Locator): Promise<Locator> {
  await moreOf(row).click();
  const m = openMenu(page);
  await expect(m).toHaveCount(1);
  return m;
}
async function itemsOf(menu: Locator): Promise<string[]> {
  return (await menu.getByRole('menuitem').allInnerTexts()).map(norm);
}
async function pick(page: Page, row: Locator, word: string): Promise<void> {
  const m = await menuOf(page, row);
  await m.getByRole('menuitem', { name: word, exact: true }).click();
}
const TILE_POST = /\/v1\/intelligence\/tiles\/[^/]+\/(acknowledge|dismiss|snooze)$/;
const posts = (flags: FlagsFake): Call[] => flags.calls.filter((c) => c.method === 'POST' && TILE_POST.test(c.path));
const pathFor = (id: string, action: string) => `/v1/intelligence/tiles/${encodeURIComponent(id)}/${action}`;
const titles = async (page: Page) => (await rows(page).locator('.pp-proposal__title').allInnerTexts()).map(norm);
async function subtitle(page: Page): Promise<string> {
  const s = actionsCard(page).locator('.pp-card__subtitle');
  return (await s.count()) ? norm(await s.innerText()) : '';
}
const viewAllBtn = (page: Page) => main(page).getByRole('button', { name: /^View all \d+$/ });
/** The Why drawer (desktop) or the Why page (phone), opened from the Why link in this scope; its pairs. */
async function whyFrom(page: Page, scope: Locator): Promise<Array<[string, string]>> {
  await scope.locator('a, button').filter({ hasText: new RegExp(`^\\s*${W.why}\\s*$`) }).first().click();
  if (phone()) {
    await expect(page).toHaveURL(/\/hire\/why\/[^/]+$/);
    await expect(main(page).locator('h1').first()).toHaveText(W.why);
    return linePairs(main(page).locator('dl').first());
  }
  await expect(whyDrawer(page)).toBeVisible();
  const got = await linePairs(whyDrawer(page).locator('dl').first());
  await page.keyboard.press('Escape');
  await expect(whyDrawer(page)).toHaveCount(0);
  return got;
}
/** The Why page for a tile id, its pairs and its whole text. */
async function whyPage(page: Page, id: string): Promise<{ pairs: Array<[string, string]>; text: string }> {
  await page.goto(`/hire/why/${encodeURIComponent(id)}`);
  await expect(main(page).locator('h1').first()).toHaveText(W.why);
  await expect(main(page).locator('dl').first()).toBeVisible();
  return { pairs: await linePairs(main(page).locator('dl').first()), text: norm(await main(page).innerText()) };
}
const sawPairs = (title: string, saw: string | null): Array<[string, string]> => [[W.rule, title], ...(saw ? [[W.saw, saw] as [string, string]] : []), [W.settings, W.version(4)]];

// ================================================================ AC-1 What it saw, offer ending (rule 1)
test.describe('NH-347 AC-1 What it saw, offer ending', () => {
  test.beforeEach(noBackendOnly);

  test('AC-1 Offer ends in 3, 2 and 1 days ("1 day"): the line in the Why from the Today row, from the Overview note and on /hire/why; "Offer" is the fixed word, the number only from why.signals_seen', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const fx = { page, signIn, cognito, modules, hire, flags };
    const list = [
      // The old `signals` field carries another number, and the tile's stage is Interview: neither may reach the line.
      exp('nh347-exp-3', 3, 'Kagiso Molefe', 'cand-kagiso', { signals: [{ signal: 'OFFER_DAYS_TO_EXPIRY', value: 9 }, { label: 'Stage', value: 'Interview', type: 'info' }], currentStage: 'INTERVIEW' }),
      exp('nh347-exp-2', 2, 'Lindo Mabaso', 'cand-tendai'),
      exp('nh347-exp-1', 1, 'Sizwe Gumede', 'cand-amahle'),
    ];
    const want: Record<string, string> = {
      'nh347-exp-3': 'Kagiso Molefe · Offer · Offer ends in 3 days',
      'nh347-exp-2': 'Lindo Mabaso · Offer · Offer ends in 2 days',
      'nh347-exp-1': 'Sizwe Gumede · Offer · Offer ends in 1 day',
    };
    await as(fx);
    await today(fx, list);
    for (const [i, t] of list.entries()) {
      const got = await whyFrom(page, rows(page).nth(i));
      expect.soft(got, `from the Today row of ${t.id}`).toEqual(sawPairs('Offer expires Friday', want[t.id]!));
      if (phone()) await today(fx, list);
    }
    // From the Batsi note on Kagiso's Overview.
    await page.goto('/hire/candidates/cand-kagiso');
    const note = main(page).locator('.pp-section-message--agent').filter({ hasText: 'Offer expires Friday' });
    await expect(note).toHaveCount(1);
    expect.soft(await whyFrom(page, note), 'from the Overview note').toEqual(sawPairs('Offer expires Friday', want['nh347-exp-3']!));
    // The Why page, at either width.
    for (const t of list) expect.soft((await whyPage(page, t.id)).pairs, `/hire/why/${t.id}`).toEqual(sawPairs('Offer expires Friday', want[t.id]!));
  });

  test('AC-1 No "What it saw" row for 0, a missing signal, null, 2.5 or -1 (only Rule and Settings version); with no entityName the line starts at "Offer"', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const fx = { page, signIn, cognito, modules, hire, flags };
    const none: Array<[string, unknown]> = [['nh347-exp-0', 0], ['nh347-exp-missing', undefined], ['nh347-exp-null', null], ['nh347-exp-half', 2.5], ['nh347-exp-neg', -1], ['nh347-exp-text', '2']];
    const list = [...none.map(([id, v]) => exp(id, v)), exp('nh347-exp-noname', 2, null)];
    await as(fx);
    await today(fx, list);
    for (const [id] of none) {
      const got = await whyPage(page, id);
      expect.soft(got.pairs, `${id}: Rule and Settings version only`).toEqual(sawPairs('Offer expires Friday', null));
      expect.soft(got.text, `${id}: no made-up line`).not.toMatch(/Offer ends|ends today|0 days|days?\b.*Offer ends/);
    }
    expect.soft((await whyPage(page, 'nh347-exp-noname')).pairs, 'no entityName').toEqual(sawPairs('Offer expires Friday', 'Offer · Offer ends in 2 days'));
  });
});

// ================================================================ AC-2 What it saw, approval waiting (rule 1)
test.describe('NH-347 AC-2 What it saw, approval waiting', () => {
  test.beforeEach(noBackendOnly);

  test('AC-2 Waiting for approval for 2, 5 and 1 days ("1 day"); no row for 0, missing, 2.5, null or -1; the row\'s meta line unchanged (with and without the Approve offers tick)', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const fx = { page, signIn, cognito, modules, hire, flags };
    const offer = { id: 'offer-5e3a91c2-0000-4000-8000-000000000347', requestedBy: 'Lerato Mokoena', draftedByMe: false };
    const list = [
      appr('nh347-appr-2', 2, 'Dineo Kruger', 'cand-w4', { offer, currentStage: 'SCREENING' }),
      appr('nh347-appr-5', 5, 'Tariro Moyo', 'cand-tariro'),
      appr('nh347-appr-1', 1, 'Pule Maseko', 'cand-w3', { offer }),
      appr('nh347-appr-0', 0, 'Vusi Naidoo', 'cand-s3'),
      appr('nh347-appr-missing', undefined, 'Amahle Dlamini', 'cand-amahle'),
      appr('nh347-appr-half', 2.5, 'Ayanda Mkhize', 'cand-ayanda'),
      appr('nh347-appr-null', null, 'Tendai Ncube', 'cand-tendai'),
      appr('nh347-appr-neg', -1, 'Bongani Mthembu', 'cand-bongani'),
    ];
    const want: Record<string, string | null> = {
      'nh347-appr-2': 'Dineo Kruger · Offer · Waiting for approval for 2 days',
      'nh347-appr-5': 'Tariro Moyo · Offer · Waiting for approval for 5 days',
      'nh347-appr-1': 'Pule Maseko · Offer · Waiting for approval for 1 day',
      'nh347-appr-0': null, 'nh347-appr-missing': null, 'nh347-appr-half': null, 'nh347-appr-null': null, 'nh347-appr-neg': null,
    };
    // Meta lines as NH-345 rule 5 and REC-UI-05 rule 3 make them (unchanged by this card).
    const metaPlain = ['Dineo Kruger · Requested by Lerato Mokoena · Waiting 2 days', 'Tariro Moyo · Offer', 'Pule Maseko · Requested by Lerato Mokoena · Waiting 1 day',
      'Vusi Naidoo · Offer', 'Amahle Dlamini · Offer', 'Ayanda Mkhize · Offer', 'Tendai Ncube · Offer', 'Bongani Mthembu · Offer'];
    await as(fx, RECRUITER_APPROVER);
    await today(fx, list);
    const metaOf = async () => (await rows(page).locator('.pp-proposal__meta').allInnerTexts()).map(norm);
    expect.soft(await metaOf(), 'with the Approve offers tick').toEqual(metaPlain.map((m, i) => (i === 0 || i === 2 ? `Approve offer: ${m}` : m)));
    for (const t of list) expect.soft((await whyPage(page, t.id)).pairs, `/hire/why/${t.id}`).toEqual(sawPairs('Offer approval waiting', want[t.id]!));
    // The drawer (or page) from the Today row says the same.
    await today(fx, list);
    expect.soft(await whyFrom(page, rows(page).nth(0)), 'from the Today row').toEqual(sawPairs('Offer approval waiting', want['nh347-appr-2']!));
  });

  test('AC-2 Without the Approve offers tick the meta line is the plain one; the What it saw line is the same', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const fx = { page, signIn, cognito, modules, hire, flags };
    const offer = { id: 'offer-5e3a91c2-0000-4000-8000-000000000347', requestedBy: 'Lerato Mokoena', draftedByMe: false };
    await as(fx);
    await today(fx, [appr('nh347-appr-2', 2, 'Dineo Kruger', 'cand-w4', { offer })]);
    expect(norm(await rows(page).first().locator('.pp-proposal__meta').innerText())).toBe('Dineo Kruger · Requested by Lerato Mokoena · Waiting 2 days');
    expect((await whyPage(page, 'nh347-appr-2')).pairs).toEqual(sawPairs('Offer approval waiting', 'Dineo Kruger · Offer · Waiting for approval for 2 days'));
  });
});

// ================================================================ AC-3 The other five stay as they were (rule 1)
test.describe('NH-347 AC-3 The other flags stay as they were', () => {
  test.beforeEach(noBackendOnly);

  test('AC-3 Missed interview, feedback overdue, panel split, Strong No and decision show no "What it saw" row, even with the two offer numbers in signals_seen; no signal name, code or raw value on any of the 11 Why pages', async ({ page, signIn, cognito, modules, hire, flags }) => {
    // NH-347.1: this test opens 16 Why pages (each a full page load, about 3 s on CI), 50 to 60 s of the 60 s limit; the limit is raised, nothing it checks is changed.
    test.setTimeout(180_000);
    const fx = { page, signIn, cognito, modules, hire, flags };
    const numbers: Seen = [{ signal: 'OFFER_DAYS_TO_EXPIRY', value: 2 }, { signal: 'APPROVAL_STEP_AGE', value: 3 }, { signal: 'DAYS_IN_CURRENT_STAGE', value: 4 }];
    const five = [
      tile('nh347-o-missed', 'cand-w3', 'Pule Maseko', 'RULE-MISSED-001', 'Missed interview', 'OFFER', [{ signal: 'INTERVIEW_MISSED', value: true }, ...numbers]),
      tile('nh347-o-feedback', 'cand-tendai', 'Tendai Ncube', 'RULE-FEEDBACK-001', 'Feedback overdue from Thabo Khumalo', 'OFFER', [{ signal: 'FEEDBACK_HOURS_OVERDUE', value: 30 }, ...numbers]),
      tile('nh347-o-panel', 'cand-s3', 'Vusi Naidoo', 'RULE-PANEL-001', 'Panel split on Vusi Naidoo', 'OFFER', [{ signal: 'PANEL_SCORE_SPREAD', value: 2.5 }, ...numbers]),
      tile('nh347-o-strongno', 'cand-bongani', 'Bongani Mthembu', 'RULE-STRONGNO-001', 'Strong no from Sipho Ndlovu: read before deciding', 'OFFER', [{ signal: 'STRONG_NO_COUNT', value: 1 }, ...numbers]),
      tile('nh347-o-decision', 'cand-tariro', 'Tariro Moyo', 'RULE-DECISION-001', 'Decision needed on Tariro Moyo', 'OFFER', [{ signal: 'ALL_INTERVIEWS_DONE', value: true }, ...numbers]),
    ];
    await as(fx);
    await today(fx, [...seedTiles(), ...five]);
    const fiveText = new Map<string, string>();
    for (const t of five) {
      const got = await whyPage(page, t.id);
      fiveText.set(t.id, got.text);
      expect.soft(got.pairs, `${t.ruleId}: Rule and Settings version only`).toEqual(sawPairs(t.title, null));
    }
    for (const f of FLAGS) {
      const got = await whyPage(page, `tile-${f.cand}-${f.rule}`);
      expect.soft(got.text, `${f.rule}: no signal name, code or raw value`).not.toMatch(SIGNAL_WORDS);
    }
    // The five pages were read above; their text is checked here without opening each a second time.
    for (const t of five) expect.soft(fiveText.get(t.id), `${t.ruleId}: no signal name, code or raw value`).not.toMatch(SIGNAL_WORDS);
  });
});

// ================================================================ AC-4 The menu (rule 2)
test.describe('NH-347 AC-4 The More actions menu', () => {
  test.beforeEach(noBackendOnly);

  test('AC-4 Every Today row has one "More actions" button, last in the row\'s actions, kit look (subtle, small, icon, ellipsis); the menu is Acknowledge, Snooze, Dismiss (Over the time limit: Acknowledge, Snooze); Escape closes it and gives focus back; opening sends nothing', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const fx = { page, signIn, cognito, modules, hire, flags };
    await as(fx);
    await today(fx, seedTiles());
    await expect(rows(page)).toHaveCount(FLAGS.length);
    const shape = await rows(page).evaluateAll((els) => els.map((el) => {
      const controls = [...el.querySelectorAll('a, button')].filter((b) => { const r = (b as HTMLElement).getBoundingClientRect(); return r.width > 0 && r.height > 0; });
      const last = controls.at(-1) as HTMLElement | undefined;
      return {
        named: controls.filter((b) => b.getAttribute('aria-label') === 'More actions').length,
        lastIsMore: last?.getAttribute('aria-label') === 'More actions' && last.tagName === 'BUTTON',
        inActions: !!last?.closest('.pp-proposal__row-actions'),
        classes: last ? [...last.classList] : [],
        text: (last?.textContent ?? '').replace(/\s+/g, ''),
        popup: last?.getAttribute('aria-haspopup') ?? null,
        // Lock check NH-347 round 1, F-1: drawn after every other control (to the right on its line, or on a later line), not only last in the page.
        drawnLast: !!last && controls.slice(0, -1).every((o) => { const a = o.getBoundingClientRect(), m = last.getBoundingClientRect(); return m.top >= a.bottom - 1 || (m.left >= a.right - 1 && m.top < a.bottom); }),
        // Lock check NH-347 round 1, F-2 (standing line 4 at every width): not see-through or hidden by itself or a parent.
        seen: (() => { for (let e: Element | null = last ?? null; e; e = e.parentElement) { const cs = getComputedStyle(e); if (Number(cs.opacity) < 0.5 || cs.visibility !== 'visible') return false; } return !!last; })(),
      };
    }));
    for (const [i, s] of shape.entries()) {
      const f = FLAGS[i]!;
      expect.soft(s.named, `${f.rule}: one More actions button`).toBe(1);
      expect.soft(s.lastIsMore, `${f.rule}: it is the row's last control`).toBe(true);
      expect.soft(s.inActions, `${f.rule}: inside the row's actions`).toBe(true);
      expect.soft(['pp-button--subtle', 'pp-button--icon', 'pp-button--small'].filter((c) => !s.classes.includes(c)), `${f.rule}: the kit's classes`).toEqual([]);
      expect.soft(s.text, `${f.rule}: no visible words on the button`).toBe('');
      expect.soft(s.popup, `${f.rule}: it opens a menu`).toBe('menu');
      expect.soft(s.drawnLast, `${f.rule}: drawn after the row's other controls`).toBe(true);
      expect.soft(s.seen, `${f.rule}: not see-through or hidden`).toBe(true);
    }
    expect.soft(await drawsIcon(moreOf(rows(page).first()), 'ellipsis'), 'the ellipsis icon').toBe(true);
    for (const [i, f] of FLAGS.entries()) {
      const row = rows(page).nth(i);
      const m = await menuOf(page, row);
      expect.soft(await itemsOf(m), `${f.rule}: the menu`).toEqual(f.rule === SLA ? ITEMS_SLA : ITEMS);
      expect.soft(await m.locator('svg').count(), `${f.rule}: text only, no icons`).toBe(0);
      await page.keyboard.press('Escape');
      await expect(openMenu(page)).toHaveCount(0);
      await expect(moreOf(row), `${f.rule}: focus back on its button`).toBeFocused();
    }
    expect(posts(flags!), 'opening and closing the menus sends nothing').toEqual([]);
  });

  test('AC-4 No More actions button on the Overview note, in the Why drawer, on the Why page or on Waiting for you', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const fx = { page, signIn, cognito, modules, hire, flags };
    await as(fx);
    await today(fx, seedTiles());
    await expect(moreOf(rows(page).first())).toHaveCount(1); // the menu is built (so the checks below are not empty)
    await rows(page).first().locator('a').filter({ hasText: W.why }).first().click();
    if (!phone()) {
      await expect(whyDrawer(page)).toBeVisible();
      await expect(whyDrawer(page).getByRole('button', { name: W.more, exact: true }), 'the Why drawer').toHaveCount(0);
      await page.keyboard.press('Escape');
    } else {
      await expect(page).toHaveURL(/\/hire\/why\//);
      await expect(main(page).getByRole('button', { name: W.more, exact: true }), 'the Why page').toHaveCount(0);
    }
    await page.goto(`/hire/why/tile-cand-bongani-${SLA}`);
    await expect(main(page).locator('dl').first()).toBeVisible();
    await expect(main(page).getByRole('button', { name: W.more, exact: true }), 'the Why page').toHaveCount(0);
    await page.goto('/hire/candidates/cand-bongani');
    await expect(main(page).locator('.pp-section-message--agent').first()).toBeVisible();
    await expect(main(page).getByRole('button', { name: W.more, exact: true }), 'the Overview').toHaveCount(0);
    await page.goto('/hire/waiting');
    await expect(main(page).locator('.pp-proposal').first()).toBeVisible();
    await expect(main(page).getByRole('button', { name: W.more, exact: true }), 'Waiting for you').toHaveCount(0);
  });
});

// ================================================================ AC-5 Acknowledge (rule 3)
test.describe('NH-347 AC-5 Acknowledge', () => {
  test.beforeEach(noBackendOnly);

  test('AC-5 One POST to .../acknowledge with the row\'s own tile id, encoded, no body, no company id; on 200 the row and the counts stay and focus is on the row\'s More actions; no second tiles read', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const fx = { page, signIn, cognito, modules, hire, flags };
    const odd = 'nh347 odd/id#1?x=y&z';
    const list = [missed('nh347-ack-a', 'Lindo Mabaso'), missed(odd, 'Sizwe Gumede'), missed('nh347-ack-c', 'Nandi Khumalo')];
    await as(fx);
    await today(fx, list);
    const reads = flags!.tileReads.length;
    const row = rowTitled(page, titleOf('Sizwe Gumede'));
    await pick(page, row, W.acknowledge);
    await expect.poll(() => posts(flags!).length).toBe(1);
    await quiet(page);
    const [c] = posts(flags!);
    expect(posts(flags!).length, 'one request').toBe(1);
    expect(c!.path, 'the row\'s own tile id, encoded').toBe(pathFor(odd, 'acknowledge'));
    expect(c!.status).toBe(200);
    expect(c!.body, 'no body').toBeNull();
    expect(c!.raw.split('\n').slice(2).join('\n'), 'nothing sent as a body').toBe('');
    expect(companyIdIn(c!), 'no company id').toEqual([]);
    expect(Object.keys(c!.query), 'no query').toEqual([]);
    await expect(rows(page)).toHaveCount(3);
    expect(await titles(page)).toEqual(list.map((t) => t.title));
    expect(await subtitle(page)).toBe(W.needYou(3));
    await expect(moreOf(row), 'focus back on the row\'s More actions').toBeFocused();
    expect(flags!.tileReads.length, 'no tiles read after the pick').toBe(reads);
    await expect(main(page).getByText(W.saveFail, { exact: true })).toHaveCount(0);
  });
});

// ================================================================ AC-6 Dismiss (rule 3)
test.describe('NH-347 AC-6 Dismiss', () => {
  test.beforeEach(noBackendOnly);

  test('AC-6 Dismiss: the row stays while the answer is held and leaves on 200; the counts, "View all" (only above 5) and the first five follow; focus goes to the next row, else the row before, else #main when the card goes; one tiles read', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const fx = { page, signIn, cognito, modules, hire, flags };
    flags!.drafts = []; // nothing waits, so the card goes with the last row
    const list = sevenTiles();
    await as(fx);
    await today(fx, list, false);
    const reads = flags!.tileReads.length;
    await expect(rows(page)).toHaveCount(5);
    expect(await subtitle(page)).toBe(W.needYou(7));
    await expect(viewAllBtn(page)).toHaveText(W.viewAll(7));
    // Dismiss row 2 with the answer held.
    flags!.refuse({ method: 'POST', path: /\/dismiss$/, hold: true, status: 200, body: { message: 'Tile dismissed successfully' } });
    await pick(page, rowTitled(page, titleOf(SEVEN[1]!)), W.dismiss);
    await expect.poll(() => posts(flags!).length).toBe(1);
    await page.waitForTimeout(500);
    expect(await titles(page), 'held: the row is still there').toEqual(SEVEN.slice(0, 5).map(titleOf));
    expect(await subtitle(page), 'held: the count is unchanged').toBe(W.needYou(7));
    flags!.release();
    await expect(rowTitled(page, titleOf(SEVEN[1]!))).toHaveCount(0);
    expect(await subtitle(page)).toBe(W.needYou(6));
    await expect(viewAllBtn(page)).toHaveText(W.viewAll(6));
    expect(await titles(page), 'the sixth row moves up').toEqual([0, 2, 3, 4, 5].map((i) => titleOf(SEVEN[i]!)));
    await expect(moreOf(rowTitled(page, titleOf(SEVEN[2]!))), 'focus on the row now in its place').toBeFocused();
    // Dismiss row 1: 5 left, no View all, all five shown.
    await pick(page, rowTitled(page, titleOf(SEVEN[0]!)), W.dismiss);
    await expect(rowTitled(page, titleOf(SEVEN[0]!))).toHaveCount(0);
    expect(await subtitle(page)).toBe(W.needYou(5));
    await expect(viewAllBtn(page)).toHaveCount(0);
    expect(await titles(page)).toEqual([2, 3, 4, 5, 6].map((i) => titleOf(SEVEN[i]!)));
    await expect(moreOf(rowTitled(page, titleOf(SEVEN[2]!)))).toBeFocused();
    // Dismiss the last row: focus on the row before.
    await pick(page, rowTitled(page, titleOf(SEVEN[6]!)), W.dismiss);
    await expect(rowTitled(page, titleOf(SEVEN[6]!))).toHaveCount(0);
    expect(await subtitle(page)).toBe(W.needYou(4));
    await expect(moreOf(rowTitled(page, titleOf(SEVEN[5]!))), 'focus on the row before').toBeFocused();
    // The rest: the card goes, focus on the main region.
    for (const i of [2, 3, 4, 5]) {
      await pick(page, rowTitled(page, titleOf(SEVEN[i]!)), W.dismiss);
      await expect(rowTitled(page, titleOf(SEVEN[i]!))).toHaveCount(0);
    }
    await expect(actionsCard(page), 'no row and nothing waiting: the card is gone').toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.activeElement?.id ?? '')).toBe('main');
    const sent = posts(flags!);
    expect(sent.map((c) => c.path), 'one Dismiss per pick, each with its row\'s id').toEqual([1, 0, 6, 2, 3, 4, 5].map((i) => pathFor(list[i]!.id, 'dismiss')));
    for (const c of sent) { expect(c.body).toBeNull(); expect(companyIdIn(c)).toEqual([]); }
    expect(flags!.tileReads.length, 'no tiles read after a pick').toBe(reads);
  });

  test('AC-6 With Waiting for you there, the card stays after the last row goes and focus is on the card', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const fx = { page, signIn, cognito, modules, hire, flags };
    await as(fx); // the seeded drafts are there, so the card has its Waiting for you link
    await today(fx, [missed('nh347-only', 'Lindo Mabaso')]);
    await expect(actionsCard(page).getByRole('link', { name: W.waiting, exact: true })).toBeVisible();
    await pick(page, rows(page).first(), W.dismiss);
    await expect(rows(page)).toHaveCount(0);
    await expect(actionsCard(page)).toHaveCount(1);
    await expect(actionsCard(page).getByRole('link', { name: W.waiting, exact: true })).toBeVisible();
    await expect.poll(() => actionsCard(page).evaluate((card) => !!document.activeElement && document.activeElement !== document.body && card.contains(document.activeElement)), 'focus on the card').toBe(true);
    expect(posts(flags!).map((c) => c.path)).toEqual([pathFor('nh347-only', 'dismiss')]);
  });
});

// ================================================================ AC-7 Snooze (rule 3)
test.describe('NH-347 AC-7 Snooze', () => {
  test.beforeEach(noBackendOnly);

  test('AC-7 Snooze sends exactly {"hours": 24} and nothing else; the row stays while held, leaves on 200; 6 rows become 5 with no View all; Over the time limit can be snoozed too', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const fx = { page, signIn, cognito, modules, hire, flags };
    const list = [...sevenTiles().slice(0, 5), overTime('nh347-ot')];
    await as(fx);
    await today(fx, list, false);
    const reads = flags!.tileReads.length;
    expect(await subtitle(page)).toBe(W.needYou(6));
    await expect(viewAllBtn(page)).toHaveText(W.viewAll(6));
    flags!.refuse({ method: 'POST', path: /\/snooze$/, hold: true, status: 200, body: { message: 'Tile snoozed successfully' } });
    await pick(page, rowTitled(page, titleOf(SEVEN[0]!)), W.snooze);
    await expect.poll(() => posts(flags!).length).toBe(1);
    await page.waitForTimeout(500);
    await expect(rowTitled(page, titleOf(SEVEN[0]!)), 'held: the row is still there').toHaveCount(1);
    flags!.release();
    await expect(rowTitled(page, titleOf(SEVEN[0]!))).toHaveCount(0);
    expect(await subtitle(page)).toBe(W.needYou(5));
    await expect(viewAllBtn(page)).toHaveCount(0);
    expect(await titles(page)).toEqual([...SEVEN.slice(1, 5).map(titleOf), 'Over time in Interview']);
    await expect(moreOf(rowTitled(page, titleOf(SEVEN[1]!)))).toBeFocused();
    await pick(page, rowTitled(page, 'Over time in Interview'), W.snooze);
    await expect(rowTitled(page, 'Over time in Interview')).toHaveCount(0);
    await expect(moreOf(rowTitled(page, titleOf(SEVEN[4]!))), 'focus on the row before').toBeFocused();
    const sent = posts(flags!);
    expect(sent.map((c) => c.path)).toEqual([pathFor(list[0]!.id, 'snooze'), pathFor('nh347-ot', 'snooze')]);
    for (const c of sent) {
      expect(c.body, 'exactly {"hours": 24}').toEqual({ hours: 24 });
      const raw = JSON.parse(c.raw.split('\n').slice(2).join('\n')) as Record<string, unknown>;
      expect(Object.keys(raw), 'no other body field').toEqual(['hours']);
      expect(raw['hours'], 'a number, not a string').toBe(24);
      expect(companyIdIn(c)).toEqual([]);
    }
    expect(flags!.tileReads.length, 'no tiles read after a pick').toBe(reads);
  });
});

// ================================================================ AC-8 One request, failures (rule 3)
test.describe('NH-347 AC-8 One request, and failures', () => {
  test.beforeEach(noBackendOnly);

  test('AC-8 While an answer is on its way the row\'s items are disabled and a second pick sends nothing', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const fx = { page, signIn, cognito, modules, hire, flags };
    await as(fx);
    await today(fx, sevenTiles().slice(0, 3));
    const row = rowTitled(page, titleOf(SEVEN[0]!));
    flags!.refuse({ method: 'POST', path: /\/dismiss$/, hold: true, status: 200, body: { message: 'ok' } });
    await pick(page, row, W.dismiss);
    await expect.poll(() => posts(flags!).length).toBe(1);
    const m = await menuOf(page, row);
    expect(await m.getByRole('menuitem').evaluateAll((els) => els.map((e) => e.getAttribute('aria-disabled'))), 'the row\'s items are disabled').toEqual(['true', 'true', 'true']);
    for (const w of ITEMS) await m.getByRole('menuitem', { name: w, exact: true }).click({ force: true }).catch(() => undefined);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    expect(posts(flags!).length, 'a second pick sends nothing').toBe(1);
    flags!.release();
    await expect(row).toHaveCount(0);
    expect(posts(flags!).length).toBe(1);
  });

  test('AC-8 For 400, 403, 404, 409, 500 and no answer: the row stays and SAVE_FAIL shows once under the list; a later 200 takes it away', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const fx = { page, signIn, cognito, modules, hire, flags };
    flags!.drafts = [];
    await as(fx);
    await today(fx, sevenTiles().slice(0, 4));
    const fails: Array<[string, number | 'abort']> = [['dismiss', 400], ['snooze', 403], ['dismiss', 404], ['snooze', 409], ['dismiss', 500], ['snooze', 'abort'], ['acknowledge', 500]];
    const row = rowTitled(page, titleOf(SEVEN[1]!));
    for (const [n, [action, status]] of fails.entries()) {
      const path = new RegExp(`/${action}$`);
      flags!.refuse(status === 'abort' ? { method: 'POST', path, abort: true } : { method: 'POST', path, status, body: { error: 'x' } });
      await pick(page, row, action === 'dismiss' ? W.dismiss : action === 'snooze' ? W.snooze : W.acknowledge);
      await expect.poll(() => posts(flags!).length).toBe(n + 1);
      await quiet(page);
      const label = `${action} ${status}`;
      await expect(row, `${label}: the row stays`).toHaveCount(1);
      await expect(rows(page), `${label}: every row stays`).toHaveCount(4);
      expect(await subtitle(page), `${label}: the count stays`).toBe(W.needYou(4));
      await expect(main(page).getByText(W.saveFail, { exact: true }), `${label}: SAVE_FAIL once`).toHaveCount(1);
      const msg = actionsCard(page).locator('.pp-section-message--danger').filter({ hasText: W.saveFail });
      await expect(msg, `${label}: a danger section message in the card`).toHaveCount(1);
      const list = await main(page).getByRole('list', { name: W.actions, exact: true }).boundingBox();
      const box = await msg.boundingBox();
      expect(list && box && box.y >= list.y + list.height - 1, `${label}: under the list`).toBe(true);
    }
    await pick(page, rowTitled(page, titleOf(SEVEN[3]!)), W.acknowledge);
    await expect.poll(() => posts(flags!).length).toBe(fails.length + 1);
    await expect(main(page).getByText(W.saveFail, { exact: true }), 'gone after a 200').toHaveCount(0);
    await expect(rows(page)).toHaveCount(4);
  });
});

// ================================================================ AC-9 Who (rule 4)
test.describe('NH-347 AC-9 Who', () => {
  test.beforeEach(noBackendOnly);

  const OTHERS: Array<[string, Who]> = [
    ['an approver', P.approver], ['an employee', P.employee], ['IT-only', P.itOnly], ['the Recruitment tick without HR', P.tickOnly],
    ['HR without the tick', P.hrNoTick], ['an admin-only person', P.admin], ['a Recruiter of a company with Recruitment off (company B)', P.recruiterB],
  ];
  for (const [label, who] of OTHERS) {
    test(`AC-9 For ${label}: no row, no More actions, and none of the three requests`, async ({ page, signIn, cognito, modules, hire, flags }) => {
      const fx = { page, signIn, cognito, modules, hire, flags };
      await as(fx, who);
      if (who.lands === '/hr') { await page.goto('/hr'); }
      await quiet(page);
      await expect(rows(page)).toHaveCount(0);
      await expect(page.getByRole('button', { name: W.more, exact: true })).toHaveCount(0);
      expect(posts(flags!)).toEqual([]);
    });
  }
});

// ================================================================ AC-10 Company walk (rule 5)
test.describe('NH-347 AC-10 Company walk', () => {
  test.beforeEach(noBackendOnly);

  test('AC-10 A signed in and picked, the app\'s Sign out, B signed in with no reload: none of A\'s rows or menus, while B\'s answer is on its way or after; B\'s picks carry only B\'s tile ids; no company id anywhere', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const fx = { page, signIn, cognito, modules, hire, flags };
    const bSecond = { ...ruleTile('B', 'cand-b2', B_FLAG.name, 'RULE-MISSED-001', 'Missed interview', 'INTERVIEW', [{ signal: 'INTERVIEW_MISSED', value: true }]), id: 'nh347-b-missed' } as Tile;
    flags!.tiles = [...seedTiles(), bSecond];
    const aIds = flags!.tiles.filter((t) => t.company === 'A').map((t) => t.id);
    const bIds = flags!.tiles.filter((t) => t.company === 'B').map((t) => t.id);
    await as(fx);
    await today(fx, flags!.tiles);
    await pick(page, rows(page).first(), W.acknowledge);
    await expect.poll(() => posts(flags!).length).toBe(1);
    await quiet(page);
    await page.getByRole('button', { name: /^Your account/ }).click();
    await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in/);
    modules!.answers.B = ['onboarding', 'recruitment'];
    const who = P.recruiterB;
    if (cognito!.subOf(who.email) === undefined) cognito!.addAccount(who);
    modules!.assign(who.email, who.company);
    hire!.assign(who);
    flags!.assign(who);
    flags!.refuse({ method: 'GET', path: /\/v1\/intelligence\/tiles$/, hold: true });
    await signIn.signInAs(who);
    await expect(page).toHaveURL(who.lands!);
    await page.waitForTimeout(600);
    const aNames = [...new Set(FLAGS.map((f) => f.name))];
    const noA = async (where: string) => {
      const html = await page.content();
      for (const n of aNames) expect.soft(html, `${where}: "${n}" of company A`).not.toContain(n);
    };
    await noA('while B\'s answer is on its way');
    await expect(page.getByRole('button', { name: W.more, exact: true }), 'no More actions while B\'s answer is on its way').toHaveCount(0);
    await expect(page.getByRole('menu'), 'no menu left open').toHaveCount(0);
    flags!.release();
    await expect(rows(page)).toHaveCount(2);
    await expect(page.getByRole('button', { name: W.more, exact: true }), 'one More actions per B row').toHaveCount(2);
    await noA('after B\'s answer');
    await pick(page, rowTitled(page, B_FLAG.title), W.acknowledge);
    await pick(page, rowTitled(page, 'Missed interview'), W.snooze);
    await expect.poll(() => posts(flags!).length).toBe(3);
    await quiet(page);
    const bPosts = posts(flags!).filter((c) => c.email === who.email);
    expect(bPosts.length, 'B\'s two picks').toBe(2);
    for (const c of bPosts) {
      const id = decodeURIComponent(TILE_POST.exec(c.path) ? c.path.split('/')[4]! : '');
      expect(bIds, `${c.path}: one of B's own tile ids`).toContain(id);
      expect(aIds, `${c.path}: never one of A's`).not.toContain(id);
      expect(c.status).toBe(200);
    }
    for (const c of [...flags!.requests, ...(hire!.calls.filter((x) => x.method !== 'OPTIONS'))]) {
      expect.soft(companyIdIn(c), `${c.method} ${c.path}`).toEqual([]);
      for (const co of Object.values(COMPANY_ID)) expect.soft(c.raw, `${c.method} ${c.path}`).not.toContain(co);
    }
    await noA('after B\'s picks');
  });
});

// ================================================================ AC-11 No model, no email (rule 6)
test.describe('NH-347 AC-11 No model, no email', () => {
  test.beforeEach(noBackendOnly);

  test('AC-11 Acknowledge, Snooze and Dismiss call no model host, no Ask Batsi chat route and no send route', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const fx = { page, signIn, cognito, modules, hire, flags };
    const seen: string[] = [];
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (/bedrock|anthropic|openai|generativelanguage/.test(u.hostname) || /ai-chat|\/chat(\/|$)|\/send(\/|$)/.test(u.pathname)) seen.push(`${r.method()} ${r.url()}`);
    });
    await as(fx);
    await today(fx, sevenTiles().slice(0, 3));
    await pick(page, rows(page).nth(0), W.acknowledge);
    await pick(page, rows(page).nth(1), W.snooze);
    await expect(rows(page)).toHaveCount(2);
    await pick(page, rows(page).nth(1), W.dismiss);
    await expect(rows(page)).toHaveCount(1);
    expect(posts(flags!).map((c) => c.path.split('/').at(-1)), 'the three picks were made').toEqual(['acknowledge', 'snooze', 'dismiss']);
    await quiet(page);
    expect(seen).toEqual([]);
    expect(flags!.sends).toEqual([]);
    expect(flags!.modelCalls).toEqual([]);
  });
});

// ================================================================ AC-12 Phone (rule 7)
test.describe('NH-347 AC-12 Phone', () => {
  test.beforeEach(noBackendOnly);
  test.beforeEach(() => test.skip(!phone(), 'Phone only: rule 7.'));

  /** Each element: drawn, inside the width, not under the top bar, not covered; and the page does not scroll sideways. */
  async function reachable(page: Page, selector: string, where: string, scroll = true): Promise<void> {
    const problems = await page.evaluate(async ([sel, sc]) => {
      const out: string[] = [];
      const width = document.documentElement.clientWidth;
      const bar = document.querySelector('pp-top-navigation')?.getBoundingClientRect();
      const targets = [...document.querySelectorAll<HTMLElement>(sel as string)];
      if (!targets.length) out.push(`nothing matches ${sel}`);
      for (const el of targets) {
        if (sc) { el.scrollIntoView({ block: 'center', inline: 'nearest' }); await new Promise((go) => requestAnimationFrame(() => requestAnimationFrame(go))); }
        const b = el.getBoundingClientRect();
        const label = `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)}"`;
        if (b.width <= 0 || b.height <= 0) { out.push(`${label} is not drawn`); continue; }
        if (b.left < -1 || b.right > width + 1) out.push(`${label} is cut off sideways (${Math.round(b.left)} to ${Math.round(b.right)})`);
        if (b.top < 0 || b.bottom > innerHeight + 1) out.push(`${label} is off the screen (${Math.round(b.top)} to ${Math.round(b.bottom)})`);
        if (bar && b.top < bar.bottom - 1 && b.bottom > 0) out.push(`${label} is under the top bar`);
        const x = Math.min(Math.max(b.left + b.width / 2, 1), width - 1), y = Math.min(Math.max(b.top + b.height / 2, 1), innerHeight - 1);
        const hit = document.elementFromPoint(x, y);
        if (hit && !el.contains(hit) && !hit.contains(el)) out.push(`${label} is covered by ${hit.tagName.toLowerCase()}.${String(hit.className).slice(0, 40)}`);
      }
      if (document.documentElement.scrollWidth > width + 1) out.push(`the page scrolls sideways (${document.documentElement.scrollWidth} wide)`);
      return out;
    }, [selector, scroll] as const);
    expect(problems, where).toEqual([]);
  }

  test('AC-12 At 390: every row\'s More actions button and the open menu (on the first and the last row) are visible, not under the top bar, no sideways scroll; the button does not sit on the row\'s other controls', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const fx = { page, signIn, cognito, modules, hire, flags };
    await as(fx);
    await today(fx, seedTiles());
    await expect(rows(page)).toHaveCount(FLAGS.length);
    await reachable(page, 'main [role="list"][aria-label="My actions today"] button[aria-label="More actions"]', 'every More actions button');
    const overlaps = await rows(page).evaluateAll((els) => els.flatMap((el) => {
      const more = el.querySelector('button[aria-label="More actions"]')?.getBoundingClientRect();
      if (!more) return ['a row without More actions'];
      const others = [...el.querySelectorAll('a, button, .pp-lozenge, .pp-proposal__title, .pp-proposal__meta')].filter((o) => o.getAttribute('aria-label') !== 'More actions');
      return others.filter((o) => { const r = o.getBoundingClientRect(); return r.width > 0 && r.left < more.right - 1 && r.right > more.left + 1 && r.top < more.bottom - 1 && r.bottom > more.top + 1; })
        .map((o) => `"${(o.textContent ?? '').trim().slice(0, 30)}" under More actions`);
    }));
    expect(overlaps, 'More actions sits on nothing else').toEqual([]);
    for (const which of ['first', 'last'] as const) {
      const row = which === 'first' ? rows(page).first() : rows(page).last();
      await moreOf(row).scrollIntoViewIfNeeded();
      await menuOf(page, row);
      await reachable(page, '[role="menu"] [role="menuitem"]', `the menu on the ${which} row`, false);
      await page.keyboard.press('Escape');
      await expect(openMenu(page)).toHaveCount(0);
    }
  });
});

// ================================================================ AC-13 Words
test.describe('NH-347 AC-13 Words', () => {
  test.beforeEach(noBackendOnly);

  test('AC-13 Only the approved words: the menu items, the button\'s name "More actions", SAVE_FAIL; never Masked, SLA, items require attention, Snoozed, Dismissed, Acknowledged, and no toast after any pick', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const fx = { page, signIn, cognito, modules, hire, flags };
    await as(fx);
    await today(fx, [exp('nh347-w-exp', 2), appr('nh347-w-appr', 3), overTime('nh347-w-ot'), ...sevenTiles().slice(0, 2)]);
    const labels = await rows(page).locator('[aria-label]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
    expect.soft(labels.filter((l) => l !== W.more), 'no other names in the rows').toEqual([]);
    const all = new Set<string>();
    for (let i = 0; i < 5; i++) {
      const m = await menuOf(page, rows(page).nth(i));
      for (const w of await itemsOf(m)) all.add(w);
      await page.keyboard.press('Escape');
    }
    expect([...all].sort(), 'only Acknowledge, Snooze and Dismiss').toEqual([...ITEMS].sort());
    // After each pick: no toast or status line, no new message in the card, and none of the words that may never show.
    const toasts = async () => page.locator('.pp-flag, [role="status"]').filter({ visible: true }).allInnerTexts();
    const after = async (what: string) => {
      await quiet(page);
      expect.soft(await toasts(), `no toast after ${what}`).toEqual([]);
      expect.soft(await actionsCard(page).locator('.pp-section-message, .pp-inline-message, .pp-banner').count(), `no message in the card after ${what}`).toBe(0);
      expect.soft(norm(await page.locator('body').innerText()), `no word that may never show, after ${what}`).not.toMatch(NEVER_347);
    };
    await pick(page, rows(page).nth(0), W.acknowledge);
    await after('Acknowledge');
    await pick(page, rowTitled(page, titleOf(SEVEN[0]!)), W.snooze);
    await after('Snooze');
    await pick(page, rowTitled(page, titleOf(SEVEN[1]!)), W.dismiss);
    await after('Dismiss');
    flags!.refuse({ method: 'POST', path: /\/acknowledge$/, status: 500 });
    await pick(page, rows(page).nth(0), W.acknowledge);
    await quiet(page);
    const msg = actionsCard(page).locator('.pp-section-message--danger');
    await expect(msg).toHaveCount(1);
    expect.soft(norm(await msg.innerText()), 'the failure says SAVE_FAIL and nothing else').toBe(W.saveFail);
    expect.soft(norm(await page.locator('body').innerText()), 'no word that may never show').not.toMatch(NEVER_347);
    expect(posts(flags!).length).toBe(4);
  });
});

// ================================================================ AC-14 pepla-dev (one dev test, item 9)
test.describe('NH-347 AC-14 pepla-dev', () => {
  const ids = JSON.parse(readFileSync(join(__dirname, 'support', 'rec-ui-05', 'dev-ids.json'), 'utf8')) as Record<string, string>;

  test('AC-14 @pepla-dev The founding Recruiter picks Acknowledge on the seeded overdue candidate\'s Today row: 200, and the row is still there after a reload (no Dismiss or Snooze on dev)', async ({ page, signIn, hr }) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers this in AC-4 to AC-8.');
    test.setTimeout(4 * 60_000);
    await signIn.open();
    await signIn.signInAs(hr);
    await expect(page).toHaveURL('/hr');
    const showAll = async () => {
      await expect(rows(page).first()).toBeVisible({ timeout: 30_000 });
      const all = viewAllBtn(page);
      if (await all.count()) await all.first().click();
    };
    await showAll();
    const row = rows(page).filter({ hasText: ids['overdueTitle']! }).filter({ hasText: 'Rec09 Seed-overdue' }).first();
    await expect(row, 'the seeded overdue candidate\'s row').toBeVisible();
    const m = await menuOf(page, row);
    expect(await itemsOf(m), 'Over the time limit: Acknowledge and Snooze').toEqual(ITEMS_SLA);
    const answer = page.waitForResponse((r) => r.request().method() === 'POST' && /\/v1\/intelligence\/tiles\/[^/]+\/acknowledge$/.test(new URL(r.url()).pathname));
    await m.getByRole('menuitem', { name: W.acknowledge, exact: true }).click();
    const r = await answer;
    expect(r.status(), `the Acknowledge answer (${(await r.text()).slice(0, 200)})`).toBe(200);
    expect(decodeURIComponent(new URL(r.url()).pathname), 'the seeded candidate\'s tile').toContain(ids['overdue']!);
    await expect(main(page).getByText(W.saveFail, { exact: true })).toHaveCount(0);
    await page.reload();
    await showAll();
    await expect(rows(page).filter({ hasText: ids['overdueTitle']! }).filter({ hasText: 'Rec09 Seed-overdue' }).first(), 'still there after a reload').toBeVisible();
  });

  test('AC-14 @pepla-dev (company B walk on pepla-dev) The walk company\'s Recruiter sends Acknowledge with company A\'s tile id and gets exactly 404; A\'s own Recruiter gets 200 for the same id', async ({ page }, testInfo) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers this in AC-10.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'pepla-dev: once, at one width.');
    test.setTimeout(6 * 60_000);
    const envOf = (k: string) => process.env[k] ?? '';
    const login = (p: string) => ({ email: envOf(`${p}_EMAIL`), password: envOf(`${p}_PASSWORD`) });
    const logins = { hr: login('E2E_HR'), companyB: login('E2E_HR_B') };
    for (const [who, l] of Object.entries(logins)) expect(l.email && l.password, `the ${who} test login is set`).toBeTruthy();
    const { devEnv } = await import('./support/ten-02/dev');
    const { region, clientId } = devEnv();
    const appEnv = readFileSync(join(REPO, 'pepla-web', 'src', 'environments', 'environment.ts'), 'utf8');
    const tfApi = (/talentFlowApiUrl\s*:\s*['"`]([^'"`]+)['"`]/.exec(appEnv)?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
    expect(tfApi, 'pepla-web\'s talentFlowApiUrl points at pepla-dev\'s TalentFlow API').toMatch(/^https:\/\/[^/]+\.execute-api\./);
    const cognitoSignIn = async (l: { email: string; password: string }) => {
      const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
        data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: l.email, PASSWORD: l.password } }),
      });
      expect(r.status(), 'signs in at Cognito').toBe(200);
      return ((await r.json()) as { AuthenticationResult: { IdToken: string } }).AuthenticationResult.IdToken;
    };
    const call = (token: string, method: string, path: string) => page.request.fetch(`${tfApi}${path}`, { method, headers: { Authorization: `Bearer ${token}` } });
    const [hrToken, bToken] = await Promise.all([cognitoSignIn(logins.hr), cognitoSignIn(logins.companyB)]);
    // A's own tile id for the seeded overdue candidate, from A's tiles answer (limit=1000, as REC-17 AC-14 reads it).
    let tileIdA = '';
    for (let i = 0; i < 12 && !tileIdA; i++) {
      const r = await call(hrToken, 'GET', '/v1/intelligence/tiles?limit=1000');
      expect(r.status(), 'A reads its tiles').toBe(200);
      const t = ((await r.json()) as { tiles: Array<{ id: string; entityId: string; ruleId: string }> }).tiles.find((x) => x.entityId === ids['overdue'] && x.ruleId === SLA);
      tileIdA = t?.id ?? '';
      if (!tileIdA) await page.waitForTimeout(10_000);
    }
    expect(tileIdA, 'A has the seeded overdue flag').not.toBe('');
    const b = await call(bToken, 'POST', `/v1/intelligence/tiles/${encodeURIComponent(tileIdA)}/acknowledge`);
    expect(b.status(), `company B with A's tile id (${(await b.text()).slice(0, 200)})`).toBe(404);
    const a = await call(hrToken, 'POST', `/v1/intelligence/tiles/${encodeURIComponent(tileIdA)}/acknowledge`);
    expect(a.status(), `A's own Recruiter, the same id (${(await a.text()).slice(0, 200)})`).toBe(200);
  });
});
