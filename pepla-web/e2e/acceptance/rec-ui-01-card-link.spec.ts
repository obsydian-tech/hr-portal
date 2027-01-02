import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { ON_DEV, type SignInPage } from './support/fixtures';
import type { CognitoFake } from './support/cognito-fake';
import type { ModulesFake } from './support/mod-02/modules-fake';
import { DS_DIR, card, dialog as moveDialog, dragCardTo, firstName, readBoard, showStage } from './support/ang-01/gallery';
import { WHO, enter, quiet, watchErrors, type HireFake } from './support/rec-ui/harness';
import { addCand, expect, readHeader, test, type RecordFake } from './support/rec-ui-02/record';
import { CARD_KIT } from './support/rec-ui-01.8/kit';

/**
 * REC-UI-02 step 8 · Board cards open the candidate record (Jira NH-320, split from NH-280 on 29 Nov 2026, amber, small).
 * Lock `acceptance-lock/rec-ui-01.8` (one squashed commit; it also moves one locked line of rec-ui-02-record.spec.ts, see below).
 * Spec: onboarding-cards/specs/REC-UI-02-later-steps.md section 5 "Step 8" (rules 1 to 4, AC-B1 to AC-B6), spec-checked in
 * REC-UI-02-later-steps-spec-check-r1.md and -r2.md. Decision D-RUI-02.20. Notes: cards/rec-ui-01.8.md. No new words.
 *
 * The no-backend tests use the REC-UI-01 harness (support/rec-ui/harness.ts) for the role, the list, Move and Not hired, and the
 * record fake of REC-UI-02 step 3 (support/rec-ui-02/record.ts) for `GET /v1/candidates/{id}`, so a click on a card really opens a
 * record and the test can read its header. Both fakes check every answer against api/openapi.yaml. Page time is the harness's.
 *
 * Pinned where the spec is silent (also in cards/rec-ui-01.8.md):
 *  - T-1 AC-B1 reads every card of every column (at 390 one stage at a time through the Stage picker). The link is the card name's
 *    own element (`.pp-person__name`), its accessible name is the full name exactly, and its href is `/hire/candidates/` plus the
 *    id with encodeURIComponent. One added candidate has an id with a space and a "#" (rule 1, "Id URL-encoded"): its href must be
 *    `/hire/candidates/cand-odd%20%237`: encoded once, never a fragment and never encoded twice. (Angular's routerLink encodes a path
 *    segment itself, so a page that also calls encodeURIComponent gives `%2520%2523`; the throwaway build showed it.) A "/" is not
 *    tried: no real id has one, and the design system's `link` is a plain address. A card holds that one link and no other.
 *  - T-2 Rule 3: a card whose Not hired is waiting (the fake's `pending`, sent as `not_hired_pending`) links the same way.
 *  - T-3 AC-B2 opens three cards of Fleet controller and one of Warehouse supervisor by a click, and one by the keyboard (focus,
 *    Enter) at 1280. Each opens `/hire/candidates/{id}` in the same tab, reads that record once, and shows that name in the header.
 *    Browser back gives `/hire/pipeline?role={same role}&view=board` with the role's title and its board. No request that changes
 *    anything is sent.
 *  - T-4 AC-B3 drags at 1280 twice: from the grip, and starting on the name link itself (a drag that starts on the link must not
 *    follow it). Each opens the Move dialog and stays on the board; Cancel closes it with nothing sent. Move and More actions open
 *    their dialog and menu and stay on the board. At 390 the board has no drag (REC-UI-01.6 AC-17): a pointer drag and a touch drag
 *    that start on the name must not open the record either, and Move and More actions behave as at 1280.
 *  - T-5 AC-B4 "the design system's touch size" is `--size-touch-target` (44px, tokens/spacing.css; the design system gives its small
 *    controls a 44px hit area on touch screens). The test probes a 44 by 44 square centred on the name link (nine points) with
 *    elementFromPoint: every point must land on the link (a pseudo-element of the link counts as the link). It also checks the link
 *    is inside the screen sideways, not under the top bar and not covered. Today's design system draws `a.pp-person__name` with no
 *    hit area of its own, so the build needs a layout rule or a design system change for this line: reported as a spec gap, the
 *    test follows the spec's words.
 *  - T-6 AC-B5 compares each card with the kit's card (support/rec-ui-01.8/kit.ts, generated at 6f59033 and at the synced ref
 *    0a95cdc, same shapes; NH-361 moved it to 87d660e: design system PR 77, phone tab strip; NH-364 moved it to 08f4186: design system PR 78, employee record parts; NH-387 moved it to 0a95cdc: design system PR 79, company logo box, company frame and word fixes; the captured screens are the same; NH-402 moved it to 3cab6e2: design system, white Board columns only (project/components/records/pipeline-board.*, built components.css); the captured screens are the same; NH-484 moved it to 0a9a8d9: design system PRs 82 and 83, new kit screens (CV card, employee record; NH-396 moved it to 24f59ef: design system PR 84, sign-up screens; NH-507 moved it to 2580190: design system PR 85, the sign-in box on small phones; NH-573 moved it to 5235644: design system PR 89, top bar; NH-574 moved it to 5308a3d: design system PR 90, top bar on phones and measured More) and one added rule for the review document list; the captured screens are the same): the pp-* path from the card to the name, the name an `a` with an href and the first child of
 *    `.pp-person__text`, followed by `.pp-person__meta`, one link per card. The app must still be synced at 5308a3d.
 *  - T-7 AC-B6 (@pepla-dev) reads its ids from support/rec-ui-01.8/dev-ids.json, written by seed-dev.py `seed_rec_ui_01_8`
 *    (the builder adds it): one role and one candidate per width at Applied (the dev run seeds once and runs both widths; the test
 *    only reads, but each width has its own candidate as the INT-UI-02/03 lesson says).
 *
 * Moves one locked line (child lock, same commit): rec-ui-02-record.spec.ts AC-R1 "The board's cards are unchanged: no link to a
 * record and no Open button (D-RUI-02.20)" said the board's cards link nowhere. It now says each card's name links to its own
 * record and there is still no Open button. The spec's grep ("may be none") missed it.
 *
 * Expected red before merge: AC-B1, AC-B2, AC-B4, AC-B5 and the moved AC-R1 line. Passes before merge: AC-B3. Judged on dev: AC-B6.
 * Every test runs at 1280 and 390 wide unless it says why not. No test calls Bedrock or any paid AI.
 */

type Fx = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null; record: RecordFake | null };

const phone = () => test.info().project.name === 'phone-390';
const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');

const ODD_ID = 'cand-odd #7';
const ODD_NAME = 'Lerato Odd-Id';
const TOUCH = 44; // --size-touch-target, src/styles/design-system/tokens/spacing.css

const main = (page: Page): Locator => page.locator('main');
const h1 = (page: Page): Locator => page.locator('main h1').first();
const hrefOf = (id: string) => `/hire/candidates/${encodeURIComponent(id)}`;
const boardUrl = (role: string) => new RegExp(`/hire/pipeline\\?role=${role}&view=board$`);
const nameLink = (scope: Locator, name: string): Locator => card(scope, name).getByRole('link', { name, exact: true });
const idOf = (hire: HireFake, name: string) => hire.world.cands.find((c) => c.name === name)!.id;
/** Requests that change something (anything but a read). */
const changes = (hire: HireFake) => hire.calls.filter((x) => x.method !== 'GET' && x.method !== 'OPTIONS').map((x) => `${x.method} ${x.path}`);

async function openBoard(page: Page, role = 'role-fleet', title = 'Fleet controller'): Promise<Locator> {
  await page.goto(`/hire/pipeline?role=${role}&view=board`);
  await expect(h1(page)).toHaveText(title);
  await expect(main(page).locator('.pp-pipeline').first()).toBeVisible();
  await quiet(page);
  return main(page);
}

/** Every stage with its cards' names, whatever the width shows (a phone shows one stage at a time: each is picked in turn). */
async function everyStage(scope: Locator, each: (stage: string, names: string[]) => Promise<void>): Promise<number> {
  let seen = 0;
  for (const col of await readBoard(scope)) {
    await showStage(scope, col.stage);
    const names = (await readBoard(scope)).find((c) => c.stage === col.stage)!.cards;
    seen += names.length;
    await each(col.stage, names);
  }
  return seen;
}

/** The record page is open for this candidate: its address, its header, and the page is no longer the board. */
async function onRecordOf(page: Page, id: string, name: string): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`${hrefOf(id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
  await expect.poll(async () => (await readHeader(page)).name, { message: `${name}'s record shows`, timeout: 10_000 }).toBe(name);
  await expect(main(page).locator('.pp-pipeline'), 'the board is gone').toHaveCount(0);
}

/** Back on the board of this role, as it was left. */
async function backOnBoard(page: Page, role: string, title: string, name: string, stage: string): Promise<void> {
  await expect(page).toHaveURL(boardUrl(role));
  await expect(h1(page)).toHaveText(title);
  await expect(main(page).locator('.pp-pipeline').first()).toBeVisible();
  await showStage(main(page), stage);
  await expect(card(main(page), name), `${name} is on the board again`).toHaveCount(1);
}

// ================================================================ AC-B1 Link
test.describe('NH-320 AC-B1 Link', () => {
  test.beforeEach(noBackendOnly);

  test('AC-B1 Every card\'s name is a link named with the candidate\'s full name, going to /hire/candidates/{id} (id URL-encoded), one link per card, a waiting Not hired card too', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, record: _r }) => {
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, record: _r };
    const { page } = fx;
    const hire = fx.hire!;
    const errors = watchErrors(page);
    addCand(hire, { id: ODD_ID, name: ODD_NAME, stage: 'SCREENING' });
    hire.world.cands.find((c) => c.id === 'cand-tendai')!.pending = { awaiting: { kind: 'HR' } } as never; // T-2, rule 3
    await enter(page, fx.signIn, fx.cognito, fx.modules, hire, WHO.recruiterA);
    const scope = await openBoard(page);
    await expect(card(scope, 'Tendai Ncube').getByText('An HR person must confirm before this is final.', { exact: true }), 'Tendai\'s Not hired is waiting').toHaveCount(1);
    const seen = await everyStage(scope, async (stage, names) => {
      for (const name of names) {
        const c = card(scope, name);
        const link = nameLink(scope, name);
        await expect(link, `${stage}: ${name}'s name is a link with the full name`).toHaveCount(1);
        await expect(link, `${stage}: the link is the card's name`).toHaveClass(/(^|\s)pp-person__name(\s|$)/);
        await expect(link, `${stage}: ${name} goes to the record, id URL-encoded`).toHaveAttribute('href', hrefOf(idOf(hire, name)));
        await expect(c.locator('a'), `${stage}: ${name}'s card holds one link`).toHaveCount(1);
        await expect(c.locator('[target]'), `${stage}: nothing on the card opens another tab`).toHaveCount(0);
      }
    });
    expect(seen, 'every open candidate of Fleet controller has a card (the kit\'s six and the added one)').toBe(7);
    await showStage(scope, 'Screening');
    await expect(nameLink(scope, ODD_NAME), 'the odd id is encoded, never a cut address or a fragment').toHaveAttribute('href', '/hire/candidates/cand-odd%20%237');
    await showStage(scope, 'Interview');
    await expect(nameLink(scope, 'Tendai Ncube'), 'the waiting card links too').toHaveAttribute('href', hrefOf('cand-tendai'));
    expect(changes(hire), 'reading the board changes nothing').toEqual([]);
    expect(errors, 'no console error').toEqual([]);
  });
});

// ================================================================ AC-B2 Open
test.describe('NH-320 AC-B2 Open', () => {
  test.beforeEach(noBackendOnly);

  test('AC-B2 A click on a card\'s name opens that candidate\'s record (read once, same tab); browser back returns to the board of the same role', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, record: _r }) => {
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, record: _r };
    const { page } = fx;
    const hire = fx.hire!;
    const record = fx.record!;
    const errors = watchErrors(page);
    await enter(page, fx.signIn, fx.cognito, fx.modules, hire, WHO.recruiterA);
    const cases = [
      ['role-fleet', 'Fleet controller', 'Bongani Mthembu', 'Interview'],
      ['role-fleet', 'Fleet controller', 'Amahle Dlamini', 'Applied'],
      ['role-fleet', 'Fleet controller', 'Kagiso Molefe', 'Offer'],
      ['role-warehouse', 'Warehouse supervisor', 'Pule Maseko', 'Interview'],
    ] as const;
    for (const [role, title, name, stage] of cases) {
      await openBoard(page, role, title);
      await showStage(main(page), stage);
      const id = idOf(hire, name);
      const before = record.reads(id).length;
      const pages = page.context().pages().length;
      await expect(nameLink(main(page), name), `${name}'s name is a link`).toHaveCount(1);
      await nameLink(main(page), name).click();
      await onRecordOf(page, id, name);
      await quiet(page);
      expect(record.reads(id).length - before, `${name}'s record is read once`).toBe(1);
      expect(page.context().pages().length, 'no new tab').toBe(pages);
      await page.goBack();
      await backOnBoard(page, role, title, name, stage);
    }
    expect(changes(hire), 'opening and going back changes nothing').toEqual([]);
    expect(errors, 'no console error').toEqual([]);
  });

  test('AC-B2 The link works from the keyboard: focus the name, Enter opens the record; back returns to the board', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, record: _r }) => {
    test.skip(phone(), 'Keyboard: at 1280 only (a phone has no keyboard to tab with).');
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, record: _r };
    const { page } = fx;
    await enter(page, fx.signIn, fx.cognito, fx.modules, fx.hire, WHO.recruiterA);
    await openBoard(page);
    const link = nameLink(main(page), 'Tariro Moyo');
    await expect(link, 'Tariro\'s name is a link').toHaveCount(1);
    await link.focus();
    await expect(link, 'the name link takes focus').toBeFocused();
    await page.keyboard.press('Enter');
    await onRecordOf(page, 'cand-tariro', 'Tariro Moyo');
    await page.goBack();
    await backOnBoard(page, 'role-fleet', 'Fleet controller', 'Tariro Moyo', 'Screening');
  });
});

// ================================================================ AC-B3 Drag and menus
test.describe('NH-320 AC-B3 Drag and menus', () => {
  test.beforeEach(noBackendOnly);

  test('AC-B3 A drag to another column opens the Move dialog, not the record, from the grip and from the name; Cancel sends nothing', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, record: _r }) => {
    test.skip(phone(), 'Drag between columns: at 1280 (at 390 the board shows one stage; the phone test below covers drags there).');
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, record: _r };
    const { page } = fx;
    const hire = fx.hire!;
    const record = fx.record!;
    await enter(page, fx.signIn, fx.cognito, fx.modules, hire, WHO.recruiterA);
    const scope = await openBoard(page);
    // From the grip (the way gallery.ts drags).
    await dragCardTo(page, scope, 'Tariro Moyo', 'Interview');
    const d1 = moveDialog(page, 'Tariro Moyo');
    await expect(d1, 'the Move dialog opens').toBeVisible();
    await expect(page, 'still on the board').toHaveURL(boardUrl('role-fleet'));
    await d1.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // Starting on the name itself (the link once built; today a plain name, so this line passes before merge too).
    const from = card(scope, 'Amahle Dlamini').locator('.pp-person__name');
    await from.scrollIntoViewIfNeeded();
    const a = (await from.boundingBox())!;
    const target = (await scope.locator('.pp-pipeline__column').filter({ has: page.locator('.pp-pipeline__column-name', { hasText: /^\s*Screening\s*$/ }) }).locator('.pp-pipeline__cards').boundingBox())!;
    await page.mouse.move(a.x + Math.min(a.width / 2, 20), a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + Math.min(a.width / 2, 20) + 8, a.y + a.height / 2 + 8, { steps: 4 });
    await page.mouse.move(target.x + target.width / 2, target.y + Math.min(target.height / 2, 40), { steps: 20 });
    await page.mouse.move(target.x + target.width / 2, target.y + Math.min(target.height / 2, 40) + 2, { steps: 2 });
    await page.mouse.up();
    const d2 = moveDialog(page, 'Amahle Dlamini');
    await expect(d2, 'a drag that starts on the name opens the Move dialog too').toBeVisible();
    await expect(page, 'and does not follow the link').toHaveURL(boardUrl('role-fleet'));
    await d2.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await quiet(page);
    await expect(page).toHaveURL(boardUrl('role-fleet'));
    expect(record.reads().length, 'no record was read').toBe(0);
    expect(hire.to('PUT', /\/stage$/), 'Cancel sent no move').toHaveLength(0);
  });

  test('AC-B3 Move and More actions open their dialog and menu and not the record', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, record: _r }) => {
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, record: _r };
    const { page } = fx;
    const record = fx.record!;
    await enter(page, fx.signIn, fx.cognito, fx.modules, fx.hire, WHO.recruiterA);
    const scope = await openBoard(page);
    for (const [name, stage] of [['Bongani Mthembu', 'Interview'], ['Amahle Dlamini', 'Applied']] as const) {
      await showStage(scope, stage);
      await scope.getByRole('button', { name: `Move ${firstName(name)}`, exact: true }).click();
      await expect(moveDialog(page, name), `Move opens ${firstName(name)}'s dialog`).toBeVisible();
      await expect(page).toHaveURL(boardUrl('role-fleet'));
      await moveDialog(page, name).getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await scope.getByRole('button', { name: `More actions for ${firstName(name)}`, exact: true }).click();
      await expect(page.getByRole('menuitem', { name: 'Not hired', exact: true }), 'More actions opens its menu').toBeVisible();
      await expect(page).toHaveURL(boardUrl('role-fleet'));
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menuitem')).toHaveCount(0);
    }
    await quiet(page);
    await expect(page).toHaveURL(boardUrl('role-fleet'));
    expect(record.reads().length, 'no record was read').toBe(0);
  });

  test('AC-B3 At 390 a pointer drag and a touch drag that start on the name do not open the record and change nothing', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, record: _r }) => {
    test.skip(!phone(), 'Phone only: at 390 the board has no drag (REC-UI-01.6 AC-17).');
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, record: _r };
    const { page } = fx;
    const hire = fx.hire!;
    const record = fx.record!;
    await enter(page, fx.signIn, fx.cognito, fx.modules, hire, WHO.recruiterA);
    const scope = await openBoard(page);
    await showStage(scope, 'Screening');
    const c = card(scope, 'Tariro Moyo');
    await c.scrollIntoViewIfNeeded();
    const nameBox = (await c.locator('.pp-person__name').boundingBox())!;
    const [x, y] = [nameBox.x + Math.min(nameBox.width / 2, 20), nameBox.y + nameBox.height / 2];
    const vw = page.viewportSize()!.width;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 12, y + 4, { steps: 4 });
    await page.mouse.move(vw - 4, y + 120, { steps: 15 });
    await page.mouse.up();
    await quiet(page);
    await expect(page, 'a pointer drag does not follow the link').toHaveURL(boardUrl('role-fleet'));
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', px: number, py: number) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: px, y: py }] });
    await touch('touchStart', x, y);
    for (let i = 1; i <= 20; i++) await touch('touchMove', x + ((vw - 4 - x) * i) / 20, y + 8 * i);
    await touch('touchEnd', vw - 4, y + 160);
    await cdp.detach();
    await quiet(page);
    await expect(page, 'a touch drag does not follow the link').toHaveURL(boardUrl('role-fleet'));
    await expect(page.getByRole('dialog'), 'no dialog opened').toHaveCount(0);
    expect(record.reads().length, 'no record was read').toBe(0);
    expect(changes(hire), 'nothing changed').toEqual([]);
  });
});

// ================================================================ AC-B4 Phone
test.describe('NH-320 AC-B4 Phone', () => {
  test.beforeEach(noBackendOnly);
  test.beforeEach(() => test.skip(!phone(), 'Phone only: the 390 line of the card.'));

  test('AC-B4 At 390 each card\'s name link is on screen, not under the top bar, not covered, and its hit area is at least the 44px touch size; tapping it opens the record', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, record: _r }) => {
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, record: _r };
    const { page } = fx;
    const hire = fx.hire!;
    await enter(page, fx.signIn, fx.cognito, fx.modules, hire, WHO.recruiterA);
    const scope = await openBoard(page);
    const problems: string[] = [];
    await everyStage(scope, async (stage, names) => {
      for (const name of names) {
        const link = nameLink(scope, name);
        await expect(link, `${stage}: ${name} has a link`).toHaveCount(1);
        await link.scrollIntoViewIfNeeded();
        problems.push(...(await link.evaluate(async (el, size) => {
          el.scrollIntoView({ block: 'center', inline: 'nearest' });
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const out: string[] = [];
          const who = (el.textContent ?? '').trim();
          const r = el.getBoundingClientRect();
          const width = document.documentElement.clientWidth;
          const bar = document.querySelector('pp-top-navigation, .pp-top-navigation')?.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) out.push(`${who}: the link has no size`);
          if (r.left < -1 || r.right > width + 1) out.push(`${who}: the link is cut off sideways (${Math.round(r.left)} to ${Math.round(r.right)})`);
          if (bar && r.top < bar.bottom - 1 && r.bottom > 0) out.push(`${who}: the link is under the top bar`);
          const cx = r.left + r.width / 2, cy = r.top + r.height / 2, h = size / 2 - 1;
          for (const [dx, dy] of [[0, 0], [-h, -h], [0, -h], [h, -h], [-h, 0], [h, 0], [-h, h], [0, h], [h, h]]) {
            const px = Math.min(Math.max(cx + dx, 1), width - 1), py = Math.min(Math.max(cy + dy, 1), innerHeight - 1);
            const hit = document.elementFromPoint(px, py);
            if (!hit || !(el === hit || el.contains(hit))) {
              out.push(`${who}: a tap ${Math.round(dx)},${Math.round(dy)} px from the link's centre lands on ${hit ? `${hit.tagName.toLowerCase()}.${String((hit as HTMLElement).className).slice(0, 40)}` : 'nothing'}, not the link (link ${Math.round(r.width)} by ${Math.round(r.height)})`);
              break;
            }
          }
          return out;
        }, TOUCH)));
      }
    });
    expect(problems, 'every name link is reachable at the touch size').toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), 'the board does not scroll sideways').toBe(true);
    await showStage(scope, 'Interview');
    await nameLink(scope, 'Tendai Ncube').tap();
    await onRecordOf(page, 'cand-tendai', 'Tendai Ncube');
    await page.goBack();
    await backOnBoard(page, 'role-fleet', 'Fleet controller', 'Tendai Ncube', 'Interview');
  });
});

// ================================================================ AC-B5 Kit match
test.describe('NH-320 AC-B5 Kit match', () => {
  test('AC-B5 The app is still synced to the design system ref the card was captured at (5308a3d; the same card at the kit ref 6f59033)', async () => {
    const sync = JSON.parse(readFileSync(join(DS_DIR, 'sync.json'), 'utf8')) as { ref: string };
    expect(sync.ref, 'a design system change needs the card captured again (a child lock)').toBe(CARD_KIT.syncRef);
  });

  test('AC-B5 Each card has the kit card\'s structure: card, body, person, text, then the name as a link with an href, followed by the meta line; one link', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, record: _r }) => {
    noBackendOnly();
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, record: _r };
    const { page } = fx;
    await enter(page, fx.signIn, fx.cognito, fx.modules, fx.hire, WHO.recruiterA);
    const scope = await openBoard(page);
    const screen = CARD_KIT.screens[phone() ? 'Pipeline, board (phone)' : 'Pipeline, board'];
    expect(screen.shapes, 'the kit draws one card shape').toHaveLength(1);
    const want = screen.shapes[0]!;
    const layout = /^pp-(inline|grow|gap-)/;
    const shapes: unknown[] = [];
    await everyStage(scope, async () => {
      shapes.push(...(await scope.locator('.pp-pipeline__column--current, .pp-pipeline__column').evaluateAll((cols, lay) => {
        const re = new RegExp(lay);
        const visible = cols.filter((c) => (c as HTMLElement).getClientRects().length > 0);
        const out: unknown[] = [];
        for (const col of new Set(visible)) {
          for (const c of col.querySelectorAll('.pp-pipeline__card')) {
            const name = c.querySelector('.pp-person__name');
            if (!name) { out.push({ missing: 'no .pp-person__name' }); continue; }
            const path: string[][] = [];
            for (let n: Element | null = name; n && n !== c.parentElement; n = n.parentElement) {
              const cls = [...n.classList].filter((x) => x.startsWith('pp-') && !re.test(x));
              if (cls.length) path.unshift(cls.filter((x) => ['pp-pipeline__card', 'pp-pipeline__card-body', 'pp-person', 'pp-person__text', 'pp-person__name'].includes(x)));
            }
            const parent = name.parentElement!;
            out.push({
              path: path.filter((p) => p.length),
              nameTag: name.tagName.toLowerCase(),
              nameHasHref: name.hasAttribute('href'),
              nameIsFirstChild: parent.firstElementChild === name,
              next: name.nextElementSibling ? [...name.nextElementSibling.classList] : null,
              links: c.querySelectorAll('a').length,
            });
          }
        }
        return out;
      }, layout.source)));
    });
    expect(shapes.length, 'cards were read').toBeGreaterThan(0);
    const kitShape = { path: want.path, nameTag: want.nameTag, nameHasHref: want.nameHasHref, nameIsFirstChild: want.nameIsFirstChild, next: want.next, links: want.links };
    for (const s of shapes) expect(s, 'the card matches the kit card').toEqual(kitShape);
  });
});

// ================================================================ AC-B6 On pepla-dev
type DevIds = { role: string; roleTitle: string; desk: { candidate: string; firstName: string; lastName: string }; phone: { candidate: string; firstName: string; lastName: string } };
const devIds = (): DevIds => JSON.parse(readFileSync(join(__dirname, 'support', 'rec-ui-01.8', 'dev-ids.json'), 'utf8')) as DevIds;

test.describe('NH-320 AC-B6 On pepla-dev', () => {
  test('AC-B6 @pepla-dev The HR test login opens the seeded role\'s board, clicks the seeded candidate\'s name and sees that candidate\'s record; back returns to the board', async ({ page, signIn, hr }) => {
    test.skip(!ON_DEV, 'Runs on pepla-dev only (seeded by seed-dev.py seed_rec_ui_01_8).');
    const ids = devIds();
    const mine = phone() ? ids.phone : ids.desk; // one candidate per width (T-7)
    const name = `${mine.firstName} ${mine.lastName}`;
    const errors = watchErrors(page);
    await signIn.open();
    await signIn.signInAs(hr);
    await expect(page).toHaveURL('/hr');
    await page.goto(`/hire/pipeline?role=${encodeURIComponent(ids.role)}&view=board`);
    await expect(h1(page)).toHaveText(ids.roleTitle);
    await expect(main(page).locator('.pp-pipeline').first()).toBeVisible();
    await showStage(main(page), 'Applied');
    const link = nameLink(main(page), name);
    await expect(link, 'the seeded card\'s name is a link').toHaveCount(1);
    await expect(link).toHaveAttribute('href', hrefOf(mine.candidate));
    const read = page.waitForResponse((r) => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith(`/v1/candidates/${mine.candidate}`));
    if (phone()) await link.tap(); else await link.click();
    expect((await read).status(), 'the record read is answered 200').toBe(200);
    await onRecordOf(page, mine.candidate, name);
    await page.goBack();
    await expect(page).toHaveURL(boardUrl(ids.role.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    await expect(h1(page)).toHaveText(ids.roleTitle);
    expect(errors, 'no console error').toEqual([]);
  });
});
