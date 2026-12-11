import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { ON_DEV, expect, test } from './support/fixtures';
import {
  ALLOWED, ALLOWED_PATTERNS, ASKED_LINE, SAMPLE, SAMPLE_PATTERNS, ASKED_NO_SOURCE, BAD_WORDS, COMPACT, CONTACT, CURRENT, DECLINED_REASON, EMERGENCY, FIXTURES, FORBIDDEN, HOOKS,
  JOBS, LATEST, NAMES_MAX, NAMES_ONE, NAMES_THREE, PAY, PERSON_STATUSES, REQUEST, REQUEST_STATUSES, STEP, UPCOMING, WR, box, emitted, expectEmitted,
  focusOf, hook, lookProblems, openParity, ownText, part, pressAnyway, readDl, readItems, readLozenges, section, setWidth, touchHeight, type Fixture,
} from './support/nh-364/parts';

/**
 * NH-364 · ER-DS · Employee record design system parts (Jira NH-364, amber). Lock acceptance-lock/nh-364: one commit with this file,
 * support/nh-364/parts.ts, cards/nh-364.md, the timing line and the move of the 17 design system pins to the new ref (D-364.13).
 * Spec: onboarding-cards/specs/NH-364.md (spec check round 2 PASS): AC-1 to AC-13, D-364.1 to D-364.14, WR-1 to WR-9.
 * Where the spec is silent, cards/nh-364.md says what these tests take (T-364.1 up).
 *
 * The parts are read on /dev/parity, in the fixture sections `section[data-nh364="<name>"]` that cards/nh-364.md lists with their sample
 * data, and driven through the page's hooks next to them (T-364.1). The tests read roles, accessible names, words, boxes, focus, the
 * existing lozenge classes and Lucide's icon shapes: no class of the new parts, no ref, hash, file text or role list (standing line 14).
 * AC-12 (the sync and the pins) is proved by the 17 moved pins and ang-01 AC-14; AC-DS-1, AC-DS-2 and AC-13 are build review proofs.
 *
 * Every test runs at 1280 and 390 wide, except AC-9 (phone only, sets 360 itself). No dev test (D-364.14). No backend: /dev/parity needs
 * no API. Nothing here calls Bedrock or any paid AI.
 */

const noBackendOnly = (): void => test.skip(ON_DEV, 'Runs in the no-backend run only.');
const isPhone = (): boolean => test.info().project.name === 'phone-390';
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const btn = (el: Locator, name: string | RegExp): Locator => el.getByRole('button', { name, exact: typeof name === 'string' ? true : undefined });
const textbox = (el: Locator, name: string): Locator => el.getByRole('textbox', { name, exact: true });
/** Text shown as text (not inside a field's value). */
const shownText = (el: Locator, text: string): Locator => el.getByText(text, { exact: true }).locator('visible=true');

async function openEdit(page: Page): Promise<Locator> {
  const card = part(page, 'section-card');
  await btn(card, CONTACT.edit).click();
  await expect(textbox(card, CONTACT.phoneLabel)).toBeVisible();
  return card;
}

test.beforeEach(async ({ page }, info) => {
  noBackendOnly();
  test.skip(info.title.startsWith('AC-9') && !isPhone(), 'A phone criterion: runs in the 390 wide run and sets 360 itself.');
  await openParity(page);
});

// ================================================================ section card

test('AC-1 section card: view shows "Contact", its values and "Edit contact"; Edit swaps in the fields in place with focus on the first; Cancel brings back the same view, focus on Edit, nothing emitted', async ({ page }) => {
  const card = part(page, 'section-card');
  await expect(card.getByRole('heading', { name: CONTACT.heading, exact: true })).toBeVisible();
  await expect(shownText(card, CONTACT.phone)).toHaveCount(1);
  await expect(shownText(card, CONTACT.email)).toHaveCount(1);
  await expect(btn(card, CONTACT.edit)).toBeVisible();
  await expect(card.getByRole('textbox'), 'the view holds no fields').toHaveCount(0);
  const dialogs = page.locator('[role="dialog"]:visible, dialog[open]');
  const dialogsBefore = await dialogs.count();

  await btn(card, CONTACT.edit).click();
  await expect(textbox(card, CONTACT.phoneLabel)).toHaveValue(CONTACT.phone);
  await expect(textbox(card, CONTACT.emailLabel)).toHaveValue(CONTACT.email);
  await expect(textbox(card, CONTACT.phoneLabel), 'focus goes to the first field').toBeFocused();
  await expect(btn(card, 'Save')).toBeVisible();
  await expect(btn(card, 'Cancel')).toBeVisible();
  await expect(shownText(card, CONTACT.phone), 'the view\'s values are gone from view while editing').toHaveCount(0);
  await expect(shownText(card, CONTACT.email)).toHaveCount(0);
  await expect(btn(card, CONTACT.edit), 'no Edit while editing').toHaveCount(0);
  await expect(dialogs, 'edit happens in place: no drawer or dialog opens').toHaveCount(dialogsBefore);

  await textbox(card, CONTACT.phoneLabel).fill('071 000 1111');
  await btn(card, 'Cancel').click();
  await expect(card.getByRole('textbox')).toHaveCount(0);
  await expect(shownText(card, CONTACT.phone), 'Cancel keeps the old value').toHaveCount(1);
  await expect(shownText(card, '071 000 1111')).toHaveCount(0);
  await expect(btn(card, CONTACT.edit), 'focus back on Edit').toBeFocused();
  expect(await emitted(page, 'section-card'), 'Cancel emits nothing').toEqual([]);

  await btn(card, CONTACT.edit).click();
  await expect(textbox(card, CONTACT.phoneLabel), 'Edit after Cancel starts from the saved values').toHaveValue(CONTACT.phone);
});

test('AC-2 section card: Save emits the values once, a second press while saving emits nothing, Save is busy; after saved() the view shows the new values and focus is on Edit', async ({ page }) => {
  const card = await openEdit(page);
  await textbox(card, CONTACT.phoneLabel).fill('071 000 1111');
  await btn(card, 'Save').click();
  const want = [{ phone: '071 000 1111', email: CONTACT.email }];
  await expectEmitted(page, 'section-card', want, 'Save emits the values once');
  await expect(btn(card, 'Save'), 'Save shows its working state').toHaveAttribute('aria-busy', 'true');
  await pressAnyway(btn(card, 'Save'));
  await pressAnyway(btn(card, 'Save'));
  await textbox(card, CONTACT.phoneLabel).press('Enter');
  await page.waitForTimeout(300);
  expect(await emitted(page, 'section-card'), 'presses while saving emit nothing').toEqual(want);

  await hook(page, 'section-card', HOOKS['section-card'].saved);
  await expect(card.getByRole('textbox')).toHaveCount(0);
  await expect(shownText(card, '071 000 1111'), 'the view shows the saved value').toHaveCount(1);
  await expect(shownText(card, CONTACT.phone)).toHaveCount(0);
  await expect(btn(card, CONTACT.edit), 'focus on Edit after saved()').toBeFocused();
  expect(await emitted(page, 'section-card')).toEqual(want);
});

test('AC-3 section card: failed() shows WR-1 as an alert and keeps every typed value; changedElsewhere() shows the latest with WR-2 and Edit starts from it; not editable has no Edit', async ({ page }) => {
  const card = await openEdit(page);
  await textbox(card, CONTACT.phoneLabel).fill('071 000 2222');
  await textbox(card, CONTACT.emailLabel).fill('thandi.new@example.com');
  await btn(card, 'Save').click();
  await expectEmitted(page, 'section-card', [{ phone: '071 000 2222', email: 'thandi.new@example.com' }], 'first save');
  await hook(page, 'section-card', HOOKS['section-card'].failed);
  const alert = card.getByRole('alert');
  await expect(alert).toHaveCount(1);
  expect(await ownText(alert), 'WR-1 in the card').toBe(WR.failed);
  await expect(textbox(card, CONTACT.phoneLabel), 'typed values kept').toHaveValue('071 000 2222');
  await expect(textbox(card, CONTACT.emailLabel)).toHaveValue('thandi.new@example.com');
  await expect(btn(card, 'Save')).not.toHaveAttribute('aria-busy', 'true');
  await expect(btn(card, 'Save')).toBeEnabled();
  await btn(card, 'Save').click();
  await expectEmitted(page, 'section-card', [
    { phone: '071 000 2222', email: 'thandi.new@example.com' }, { phone: '071 000 2222', email: 'thandi.new@example.com' },
  ], 'Save works again after a failure');

  // changed elsewhere, from a fresh page
  await openParity(page);
  const fresh = await openEdit(page);
  await textbox(fresh, CONTACT.phoneLabel).fill('071 000 3333');
  await btn(fresh, 'Save').click();
  await expectEmitted(page, 'section-card', [{ phone: '071 000 3333', email: CONTACT.email }], 'save before the conflict');
  await hook(page, 'section-card', HOOKS['section-card'].changed);
  await expect(fresh.getByRole('textbox'), 'the view comes back').toHaveCount(0);
  await expect(shownText(fresh, LATEST.phone), 'the latest values').toHaveCount(1);
  await expect(shownText(fresh, LATEST.email)).toHaveCount(1);
  await expect(shownText(fresh, '071 000 3333'), 'not the stale typed value').toHaveCount(0);
  await expect(shownText(fresh, CONTACT.phone)).toHaveCount(0);
  const note = fresh.getByText(WR.changed, { exact: true });
  await expect(note, 'WR-2 in the card').toBeVisible();
  await btn(fresh, CONTACT.edit).click();
  await expect(textbox(fresh, CONTACT.phoneLabel), 'Edit starts from the latest').toHaveValue(LATEST.phone);
  await expect(textbox(fresh, CONTACT.emailLabel)).toHaveValue(LATEST.email);

  const locked = part(page, 'section-card-locked');
  await expect(locked.getByRole('heading', { name: CONTACT.heading, exact: true })).toBeVisible();
  await expect(shownText(locked, CONTACT.phone)).toHaveCount(1);
  await expect(locked.getByRole('button', { name: /edit/i }), 'editable false: no Edit').toHaveCount(0);
});

// ================================================================ repeat group

test('AC-4 repeat group: one item has no Remove; Add adds "Emergency contact 2" with focus in it; Remove renumbers and moves focus to the heading before; at max 2 there is no Add and WR-5 shows', async ({ page }) => {
  const one = part(page, 'repeat-group');
  expect(await readItems(one)).toEqual([{ heading: 'Emergency contact 1', name: NAMES_ONE[0] }]);
  await expect(btn(one, /^Remove/), 'at least one: no Remove with one item').toHaveCount(0);
  await btn(one, EMERGENCY.add).click();
  await expect.poll(() => readItems(one), { message: 'an empty item at the end' }).toEqual([{ heading: 'Emergency contact 1', name: NAMES_ONE[0] }, { heading: 'Emergency contact 2', name: '' }]);
  await expect.poll(() => focusOf(page), { message: 'focus in the new item\'s first field' }).toMatchObject({ tag: 'input', within: 'Emergency contact 2', label: EMERGENCY.nameLabel, value: '' });
  await expect(btn(one, 'Remove emergency contact 2')).toBeVisible();
  await expect(btn(one, 'Remove emergency contact 1')).toBeVisible();
  await btn(one, 'Remove emergency contact 2').click();
  await expect.poll(() => readItems(one)).toEqual([{ heading: 'Emergency contact 1', name: NAMES_ONE[0] }]);
  await expect.poll(async () => (await focusOf(page)).inLegend, { message: 'focus on the heading of the item before' }).toBe('Emergency contact 1');
  await expect(btn(one, /^Remove/)).toHaveCount(0);

  const three = part(page, 'repeat-group-three');
  expect(await readItems(three)).toEqual(NAMES_THREE.map((name, i) => ({ heading: `Emergency contact ${i + 1}`, name })));
  await btn(three, 'Remove emergency contact 2').click();
  await expect.poll(() => readItems(three), { message: 'the second is removed and the last is renumbered' }).toEqual([
    { heading: 'Emergency contact 1', name: NAMES_THREE[0] }, { heading: 'Emergency contact 2', name: NAMES_THREE[2] },
  ]);
  await expect.poll(async () => (await focusOf(page)).inLegend, { message: 'focus on the heading before the removed one' }).toBe('Emergency contact 1');
  await btn(three, 'Remove emergency contact 1').click();
  await expect.poll(() => readItems(three)).toEqual([{ heading: 'Emergency contact 1', name: NAMES_THREE[2] }]);
  await expect.poll(async () => (await focusOf(page)).inLegend, { message: 'removing the first: focus on the first remaining item' }).toBe('Emergency contact 1');

  const max = part(page, 'repeat-group-max');
  expect(await readItems(max)).toEqual(NAMES_MAX.map((name, i) => ({ heading: `Emergency contact ${i + 1}`, name })));
  await expect(btn(max, EMERGENCY.add), 'no Add at the limit').toHaveCount(0);
  await expect(max.getByText(WR.max(2), { exact: true }), 'WR-5 in its place').toBeVisible();
  await btn(max, 'Remove emergency contact 2').click();
  await expect(btn(max, EMERGENCY.add), 'under the limit Add is back').toBeVisible();
  await expect(max.getByText(WR.max(2), { exact: true })).toHaveCount(0);
  await btn(max, EMERGENCY.add).click();
  await expect(btn(max, EMERGENCY.add), 'back at the limit').toHaveCount(0);
  await expect(max.getByText(WR.max(2), { exact: true })).toBeVisible();

  for (const g of [one, three, max]) {
    const sets = await g.locator('fieldset').evaluateAll((fs) => fs.map((x) => !!x.querySelector(':scope > legend')));
    expect(sets.every(Boolean), 'each item is a fieldset with a legend').toBe(true);
  }
});

// ================================================================ dated history

async function lines(list: Locator): Promise<Locator[]> {
  const items = list.locator(':scope > li');
  return Array.from({ length: await items.count() }, (_, i) => items.nth(i));
}

test('AC-5 dated history: newest start first, "From {start}" and "{start} to {end}" in full, one Current on today\'s line, Upcoming on the future line, a named list, a Hidden value still shows', async ({ page }) => {
  const jobs = part(page, 'dated-history').getByRole('list', { name: JOBS.label, exact: true });
  await expect(jobs).toBeVisible();
  expect(await jobs.evaluate((e) => e.tagName)).toBe('OL');
  const ls = await lines(jobs);
  expect(ls.length).toBe(3);
  const want = [
    { title: 'Head baker', range: 'From 1 Jan 2027', look: UPCOMING },
    { title: 'Baker', range: 'From 1 Sep 2026', look: CURRENT },
    { title: 'Junior baker', range: '1 Mar 2025 to 31 Aug 2026', look: null },
  ];
  const problems: string[] = [];
  for (const [i, w] of want.entries()) {
    const li = ls[i];
    if ((await li.getByText(w.title, { exact: true }).count()) !== 1) problems.push(`line ${i + 1} is not "${w.title}" (newest start first)`);
    if ((await li.getByText(w.range, { exact: true }).count()) !== 1) problems.push(`line ${i + 1} ("${w.title}") does not say "${w.range}"`);
    const loz = await readLozenges(li);
    if (!w.look) { if (loz.length) problems.push(`line ${i + 1} ("${w.title}", past) has a lozenge "${loz.map((l) => l.word).join(', ')}"`); }
    else if (loz.length !== 1) problems.push(`line ${i + 1} ("${w.title}") has ${loz.length} lozenges, not one "${w.look.word}"`);
    else problems.push(...lookProblems(loz[0], w.look, `line ${i + 1}`));
  }
  await expect(ls[1].getByText('Bakery · Promotion', { exact: true }), 'the meta line').toBeVisible();
  expect(problems).toEqual([]);
  expect((await readLozenges(jobs)).filter((l) => l.word === 'Current').length, 'exactly one Current').toBe(1);

  // Today is the last day of a range: that line is still Current; the next one is Upcoming. Each line holds a Hidden value.
  const pay = part(page, 'dated-history-edge').getByRole('list', { name: PAY.label, exact: true });
  const ps = await lines(pay);
  expect(ps.length).toBe(2);
  await expect(ps[0].getByText('From 1 Sep 2026', { exact: true })).toHaveCount(1);
  await expect(ps[1].getByText('1 Mar 2025 to 31 Aug 2026', { exact: true })).toHaveCount(1);
  const p0 = await readLozenges(ps[0]);
  const p1 = await readLozenges(ps[1]);
  expect([...lookProblems(p0[0] ?? { word: '', classes: [], shape: '' }, UPCOMING, 'pay line 1'), ...lookProblems(p1[0] ?? { word: '', classes: [], shape: '' }, CURRENT, 'pay line 2'),
    ...(p0.length === 1 && p1.length === 1 ? [] : ['each pay line has exactly one lozenge'])]).toEqual([]);
  await expect(ps[1].getByText(PAY.lines[0].value, { exact: true })).toHaveCount(0);
  await btn(ps[1], 'Show').click();
  await expect(ps[1].getByText(PAY.lines[0].value, { exact: true }), 'Show reveals the value in its line').toBeVisible();
  await expect(btn(ps[1], 'Hide')).toBeVisible();
  await expect(ps[0].getByText(PAY.lines[1].value, { exact: true }), 'the other line stays hidden').toHaveCount(0);
});

// ================================================================ request card

test('AC-6 request card, full: title, status, the Asked line, Now, Asked for and Proof; Decline needs a trimmed reason; Approve emits once; busy presses do nothing; failed() keeps the reason; decide false shows no actions', async ({ page }) => {
  const card = part(page, 'request-card');
  await expect(card.getByText(REQUEST.title, { exact: true })).toBeVisible();
  const loz = await readLozenges(card);
  expect(loz.length).toBe(1);
  expect(lookProblems(loz[0], REQUEST_STATUSES[0], 'request card')).toEqual([]);
  await expect(card.getByText(ASKED_LINE), 'the Asked line').toHaveCount(1);
  const dl = await readDl(card);
  expect({ now: dl['Now'], askedFor: dl['Asked for'], proof: dl['Proof'] }).toEqual({ now: REQUEST.now, askedFor: REQUEST.askedFor, proof: REQUEST.proof });
  await expect(card.getByRole('link', { name: REQUEST.proof, exact: true }), 'Proof is a link').toBeVisible();

  const reason = card.getByRole('textbox', { name: WR.reasonLabel, exact: true });
  await expect(reason).toBeVisible();
  await btn(card, 'Decline').click();
  await expect(card.getByText(WR.noReason, { exact: true }), 'WR-8 with no reason').toBeVisible();
  await reason.fill('   ');
  await btn(card, 'Decline').click();
  await expect(card.getByText(WR.noReason, { exact: true })).toBeVisible();
  await page.waitForTimeout(200);
  expect(await emitted(page, 'request-card'), 'no reason, no decline').toEqual([]);

  await reason.fill(' Wrong account ');
  await btn(card, 'Decline').click();
  await expectEmitted(page, 'request-card', [{ decline: 'Wrong account' }], 'the trimmed reason, once');
  await expect(btn(card, 'Decline'), 'Decline is working').toHaveAttribute('aria-busy', 'true');
  await pressAnyway(btn(card, 'Decline'));
  await pressAnyway(btn(card, 'Approve'));
  await page.waitForTimeout(300);
  expect(await emitted(page, 'request-card'), 'nothing more while working').toEqual([{ decline: 'Wrong account' }]);
  await hook(page, 'request-card', HOOKS['request-card'].failed);
  const alert = card.getByRole('alert');
  await expect(alert).toHaveCount(1);
  expect(await ownText(alert), 'WR-1 in the card').toBe(WR.failed);
  await expect(reason, 'the typed reason is kept').toHaveValue(' Wrong account ');
  await expect(btn(card, 'Decline')).not.toHaveAttribute('aria-busy', 'true');
  await expect(btn(card, 'Approve')).not.toHaveAttribute('aria-busy', 'true');

  await btn(card, 'Approve').click();
  await expectEmitted(page, 'request-card', [{ decline: 'Wrong account' }, 'approve'], 'Approve emits once');
  await expect(btn(card, 'Approve'), 'Approve is working').toHaveAttribute('aria-busy', 'true');
  await pressAnyway(btn(card, 'Approve'));
  await pressAnyway(btn(card, 'Decline'));
  await page.waitForTimeout(300);
  expect(await emitted(page, 'request-card')).toEqual([{ decline: 'Wrong account' }, 'approve']);
  await hook(page, 'request-card', HOOKS['request-card'].done);
  await expect(btn(card, 'Approve').or(btn(card, 'Decline')).first(), 'done() ends the working state').not.toHaveAttribute('aria-busy', 'true');

  const quiet = part(page, 'request-card-quiet');
  await expect(quiet.getByText(REQUEST.title, { exact: true })).toBeVisible();
  await expect(btn(quiet, 'Approve'), 'decide false: no Approve').toHaveCount(0);
  await expect(btn(quiet, 'Decline'), 'decide false: no Decline').toHaveCount(0);
  await expect(quiet.getByRole('textbox'), 'decide false: no reason box').toHaveCount(0);
  await expect(quiet.getByText(ASKED_NO_SOURCE), 'no source: the line ends at the time').toHaveCount(1);
  expect(await ownText(quiet), 'no " · from" without a source').not.toMatch(/·\s*from/);
  const q = await readLozenges(quiet);
  expect(q.length === 1 ? lookProblems(q[0], REQUEST_STATUSES[1], 'quiet card') : ['one lozenge']).toEqual([]);
});

test('AC-7 request card, compact and declined: title, status, one line, the named actions each emit once; a Declined card shows "Reason: {reason}"', async ({ page }) => {
  const c = part(page, 'request-card-compact');
  await expect(c.getByText(COMPACT.title, { exact: true })).toBeVisible();
  const loz = await readLozenges(c);
  expect(loz.length === 1 ? lookProblems(loz[0], REQUEST_STATUSES[0], 'compact card') : [`${loz.length} lozenges`]).toEqual([]);
  await expect(c.getByText(COMPACT.line, { exact: true })).toBeVisible();
  const names = await c.getByRole('button').evaluateAll((bs) => bs.map((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').replace(/\s+/g, ' ').trim()));
  expect(names, 'only the actions the screen named').toEqual(COMPACT.actions);
  await expect(c.getByRole('textbox')).toHaveCount(0);
  expect(Object.keys(await readDl(c)), 'compact: no Now / Asked for list').toEqual([]);
  await btn(c, 'View').click();
  await expectEmitted(page, 'request-card-compact', ['View'], 'View once');
  await btn(c, 'Cancel request').click();
  await expectEmitted(page, 'request-card-compact', ['View', 'Cancel request'], 'Cancel request once');

  const d = part(page, 'request-card-declined');
  const dl = await readLozenges(d);
  expect(dl.length === 1 ? lookProblems(dl[0], REQUEST_STATUSES[2], 'declined card') : [`${dl.length} lozenges`]).toEqual([]);
  await expect(d.getByText(WR.reason(DECLINED_REASON), { exact: true }), 'the decline reason').toBeVisible();
  await expect(btn(d, 'Approve')).toHaveCount(0);
});

// ================================================================ status words

/** The host's text outside its lozenge. */
const outsideLozenge = (host: Locator): Promise<string> => host.evaluate((h) => {
  const c = h.cloneNode(true) as HTMLElement;
  c.querySelectorAll('.pp-lozenge').forEach((l) => l.remove());
  return (c.textContent ?? '').replace(/\s+/g, ' ').trim();
});

test('AC-8 status words: five person statuses and four request statuses with the D-364.8 look and icon, the step after "New employee", never red', async ({ page }) => {
  const problems: string[] = [];
  const people = section(page, 'person-status').locator(':scope > *');
  expect(await people.count(), 'five person statuses').toBe(5);
  for (const [i, want] of PERSON_STATUSES.entries()) {
    const host = people.nth(i);
    const loz = await readLozenges(host);
    if (loz.length !== 1) { problems.push(`person status ${i + 1}: ${loz.length} lozenges`); continue; }
    problems.push(...lookProblems(loz[0], want, `person status ${i + 1}`));
    const rest = await outsideLozenge(host);
    const expected = i === 0 ? STEP : '';
    if (rest !== expected) problems.push(`person status ${i + 1}: beside the lozenge it reads "${rest}", not "${expected}"`);
  }
  // The step comes after the lozenge, outside it.
  const first = people.nth(0);
  const order = await first.evaluate((h, step) => {
    const l = h.querySelector('.pp-lozenge');
    const walker = document.createTreeWalker(h, NodeFilter.SHOW_TEXT);
    let n: Node | null;
    while ((n = walker.nextNode())) if ((n.textContent ?? '').includes(step)) return l ? { inLozenge: l.contains(n), after: !!(l.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING) } : null;
    return null;
  }, STEP);
  expect(order, 'the step text sits after the lozenge, not in it').toEqual({ inLozenge: false, after: true });

  const reqs = section(page, 'request-status').locator(':scope > *');
  expect(await reqs.count(), 'four request statuses').toBe(4);
  for (const [i, want] of REQUEST_STATUSES.entries()) {
    const host = reqs.nth(i);
    const loz = await readLozenges(host);
    if (loz.length !== 1) { problems.push(`request status ${i + 1}: ${loz.length} lozenges`); continue; }
    problems.push(...lookProblems(loz[0], want, `request status ${i + 1}`));
    const rest = await outsideLozenge(host);
    if (rest) problems.push(`request status ${i + 1}: beside the lozenge it reads "${rest}"`);
  }
  for (const name of FIXTURES) {
    const red = await section(page, name).locator('.pp-lozenge--danger').count();
    if (red) problems.push(`${name}: ${red} red lozenge(s)`);
  }
  expect(problems).toEqual([]);
});

// ================================================================ phone

/** Every heading and button of a part is on screen, uncovered, inside the page; the part does not scroll sideways; buttons are 44 tall. */
async function phoneProblems(page: Page, name: Fixture, w: number): Promise<string[]> {
  const out: string[] = [];
  const where = `${name} at ${w}`;
  const host = part(page, name);
  await host.scrollIntoViewIfNeeded();
  const overflow = await host.evaluate((h) => {
    const bad: string[] = [];
    for (const e of [h, ...h.querySelectorAll('*')] as HTMLElement[]) {
      const cs = getComputedStyle(e);
      if (e.scrollWidth > e.clientWidth + 1 && !['visible', 'clip'].includes(cs.overflowX) && e.clientWidth > 0) bad.push(`${e.tagName.toLowerCase()} scrolls sideways (${e.scrollWidth} for ${e.clientWidth})`);
    }
    const r = h.getBoundingClientRect();
    if (r.left < -0.5 || r.right > document.documentElement.clientWidth + 0.5) bad.push(`the part runs past the page (${Math.round(r.left)}-${Math.round(r.right)} of ${document.documentElement.clientWidth})`);
    return bad;
  });
  out.push(...overflow.map((o) => `${where}: ${o}`));
  const things = host.locator('button:visible, h1:visible, h2:visible, h3:visible, h4:visible, legend:visible, [role="heading"]:visible');
  const n = await things.count();
  for (let i = 0; i < n; i++) {
    const t = things.nth(i);
    await t.scrollIntoViewIfNeeded();
    const info = await t.evaluate((e) => {
      const r = e.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const cx = Math.min(Math.max(r.left + r.width / 2, 1), vw - 1);
      const cy = r.top + Math.min(r.height / 2, 10);
      const top = document.elementFromPoint(cx, cy);
      return {
        label: (e.getAttribute('aria-label') ?? e.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40), tag: e.tagName.toLowerCase(),
        inside: r.left >= -0.5 && r.right <= vw + 0.5, covered: !!top && top !== e && !e.contains(top) && !top.contains(e), w: r.width, h: r.height,
      };
    });
    if (!info.inside) out.push(`${where}: ${info.tag} "${info.label}" runs past the page`);
    if (info.covered) out.push(`${where}: ${info.tag} "${info.label}" is covered`);
    if (info.w < 1 || info.h < 1) out.push(`${where}: ${info.tag} "${info.label}" is not drawn`);
    if (info.tag === 'button') {
      const th = await touchHeight(t);
      if (th < 44 - 0.5) out.push(`${where}: button "${info.label}" is ${Math.round(th)} px to a finger, under 44`);
    }
  }
  return out;
}

/** Two buttons stacked: the first above the second, each the full width of the field above them (the card's content width). */
async function stackProblems(card: Locator, first: string, second: string, field: Locator, where: string): Promise<string[]> {
  const out: string[] = [];
  const a = await box(btn(card, first));
  const b = await box(btn(card, second));
  const f = await box(field);
  if (!(a.b <= b.t + 0.5)) out.push(`${where}: "${first}" is not above "${second}" (${Math.round(a.t)}-${Math.round(a.b)} vs ${Math.round(b.t)}-${Math.round(b.b)})`);
  for (const [n, x] of [[first, a], [second, b]] as const) {
    if (Math.abs(x.l - f.l) > 1 || Math.abs(x.r - f.r) > 1) out.push(`${where}: "${n}" is ${Math.round(x.l)}-${Math.round(x.r)}, not the full width ${Math.round(f.l)}-${Math.round(f.r)}`);
  }
  return out;
}

test('AC-9 phone: at 390 (and 360 for the section and request cards) every heading and button is shown, nothing scrolls sideways, buttons are 44 tall, Save over Cancel and Approve over Decline at full width', async ({ page }) => {
  test.skip(!isPhone(), 'A phone criterion: runs in the 390 wide run and sets 360 itself.');
  const problems: string[] = [];
  for (const w of [390, 360]) {
    await setWidth(page, w);
    const names: Fixture[] = w === 390 ? [...FIXTURES] : ['section-card', 'request-card', 'request-card-compact'];
    for (const name of names) problems.push(...(await phoneProblems(page, name, w)));

    // section card in edit: Save above Cancel, both full width
    const card = part(page, 'section-card');
    if (!(await textbox(card, CONTACT.phoneLabel).count())) await btn(card, CONTACT.edit).click();
    await expect(textbox(card, CONTACT.phoneLabel)).toBeVisible();
    problems.push(...(await phoneProblems(page, 'section-card', w)).map((p) => `${p} (editing)`));
    problems.push(...(await stackProblems(card, 'Save', 'Cancel', textbox(card, CONTACT.emailLabel), `section card at ${w}`)));

    // request card: Approve above Decline, full width; Now above Asked for
    const req = part(page, 'request-card');
    problems.push(...(await stackProblems(req, 'Approve', 'Decline', req.getByRole('textbox', { name: WR.reasonLabel, exact: true }), `request card at ${w}`)));
    const stacked = await req.evaluate((root) => {
      const dt = (t: string) => [...root.querySelectorAll('dt')].find((d) => (d.textContent ?? '').trim() === t);
      const now = dt('Now'); const asked = dt('Asked for');
      let nowDd = now?.nextElementSibling; while (nowDd && nowDd.tagName !== 'DD') nowDd = nowDd.nextElementSibling;
      if (!now || !asked || !nowDd) return 'no Now / Asked for';
      const a = nowDd.getBoundingClientRect(); const b = asked.getBoundingClientRect();
      return a.bottom <= b.top + 0.5 ? '' : `Now (${Math.round(a.top)}-${Math.round(a.bottom)}) is not above Asked for (${Math.round(b.top)})`;
    });
    if (stacked) problems.push(`request card at ${w}: ${stacked}`);
  }

  await setWidth(page, 390);
  // repeat group: Remove on the item's heading row
  const three = part(page, 'repeat-group-three');
  const legend = three.locator('fieldset').nth(1).locator(':scope > legend');
  const lb = await box(legend);
  const rb = await box(btn(three, 'Remove emergency contact 2'));
  if (!(rb.t < lb.b && rb.b > lb.t)) problems.push(`repeat group at 390: Remove (${Math.round(rb.t)}-${Math.round(rb.b)}) is not on the heading row (${Math.round(lb.t)}-${Math.round(lb.b)})`);
  // dated history: the range above the title
  const jobs = part(page, 'dated-history').getByRole('list', { name: JOBS.label, exact: true });
  const li = jobs.locator(':scope > li').nth(1);
  const range = await box(li.getByText('From 1 Sep 2026', { exact: true }));
  const title = await box(li.getByText('Baker', { exact: true }));
  if (!(range.b <= title.t + 0.5)) problems.push(`dated history at 390: the range (${Math.round(range.t)}-${Math.round(range.b)}) is not above the title (${Math.round(title.t)})`);
  expect(problems).toEqual([]);
});

// ================================================================ accessibility

test('AC-10 accessibility: axe finds nothing in any fixture, in view, edit, failure and limit states; every button has a name; the reason box is labelled', async ({ page }) => {
  const scan = async (why: string) => {
    const builder = new AxeBuilder({ page }).withTags(AXE_TAGS);
    for (const name of FIXTURES) builder.include(`section[data-nh364="${name}"]`);
    const r = await builder.analyze();
    return r.violations.map((v) => `${why}: ${v.id} (${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')})`);
  };
  const problems = await scan('view');
  const unnamed = await page.locator('section[data-nh364] button').evaluateAll((bs) => bs.filter((b) => !((b.getAttribute('aria-label') ?? b.textContent ?? '').trim())).length);
  if (unnamed) problems.push(`${unnamed} button(s) with no name`);
  await expect(page.locator('section[data-nh364="request-card"] textarea')).toHaveCount(1);
  await expect(part(page, 'request-card').getByLabel(WR.reasonLabel, { exact: true }), 'the reason box is labelled').toHaveCount(1);

  const card = await openEdit(page);
  await btn(part(page, 'repeat-group'), EMERGENCY.add).click();
  await btn(part(page, 'request-card'), 'Decline').click(); // WR-8 shown
  problems.push(...(await scan('editing, an added item, no reason')));
  await btn(card, 'Save').click();
  await hook(page, 'section-card', HOOKS['section-card'].failed);
  await expect(card.getByRole('alert')).toHaveCount(1);
  problems.push(...(await scan('save failed')));
  await openParity(page);
  await openEdit(page);
  await btn(part(page, 'section-card'), 'Save').click();
  await hook(page, 'section-card', HOOKS['section-card'].changed);
  await expect(part(page, 'section-card').getByText(WR.changed, { exact: true })).toBeVisible();
  problems.push(...(await scan('changed elsewhere')));
  expect(problems).toEqual([]);
});

// ================================================================ words

/** The text a person reads on each button, lozenge, legend, message, label and list name in a section. */
async function partWords(el: Locator): Promise<Array<{ kind: string; text: string }>> {
  return el.evaluate((root) => {
    const fold = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
    const own = (e: Element) => { const c = e.cloneNode(true) as HTMLElement; c.querySelectorAll('button, svg').forEach((b) => b.remove()); return fold(c.textContent); };
    const out: Array<{ kind: string; text: string }> = [];
    const visible = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
    for (const b of root.querySelectorAll('button')) if (visible(b)) { out.push({ kind: 'button', text: fold(b.textContent) }); if (b.getAttribute('aria-label')) out.push({ kind: 'button name', text: fold(b.getAttribute('aria-label')) }); }
    for (const l of root.querySelectorAll('.pp-lozenge')) out.push({ kind: 'lozenge', text: fold(l.textContent) });
    for (const l of root.querySelectorAll('legend')) out.push({ kind: 'legend', text: own(l) });
    for (const m of root.querySelectorAll('[role="alert"], .pp-inline-message, .pp-section-message')) if (fold(m.textContent)) out.push({ kind: 'message', text: fold(m.textContent) });
    for (const l of root.querySelectorAll('label, dt')) out.push({ kind: 'label', text: own(l) });
    for (const l of root.querySelectorAll('ol, ul')) if (l.getAttribute('aria-label')) out.push({ kind: 'list name', text: fold(l.getAttribute('aria-label')) });
    return out;
  });
}

test('AC-11 words: every button, lozenge, legend, message, label and list name in the fixtures is a listed string; no "masked", "work email", "AI" or "pending"; the new parity sections exist and say none of those', async ({ page }) => {
  const problems: string[] = [];
  const check = async (why: string) => {
    for (const name of FIXTURES) {
      for (const w of await partWords(section(page, name))) {
        if (!w.text) continue;
        if (!ALLOWED.has(w.text) && !ALLOWED_PATTERNS.some((p) => p.test(w.text)) && !(name === 'request-card-declined' && w.text === WR.reason(DECLINED_REASON))) {
          problems.push(`${why}, ${name}: ${w.kind} "${w.text}" is not a listed string`);
        }
      }
      const all = await section(page, name).evaluate((e) => (e as HTMLElement).innerText);
      // Nothing else at all: once the listed strings and the sample data are taken out, only spacing and punctuation may be left.
      let rest = all;
      for (const re of [...SAMPLE_PATTERNS, /Emergency contact [1-9]/g]) rest = rest.replace(re, ' ');
      for (const t of [...ALLOWED, ...SAMPLE].sort((a, b) => b.length - a.length)) rest = rest.split(t).join(' ');
      rest = rest.replace(/[\s·•,.:;()*]+/g, ' ').trim();
      if (rest) problems.push(`${why}, ${name}: words that are neither listed nor sample data: "${rest.slice(0, 120)}"`);
      if (FORBIDDEN.test(all)) problems.push(`${why}, ${name}: says "${all.match(FORBIDDEN)![0]}"`);
      if (BAD_WORDS.test(all)) problems.push(`${why}, ${name}: shows "${all.match(BAD_WORDS)![0]}"`);
    }
  };
  await check('view');
  const card = await openEdit(page);
  await btn(part(page, 'request-card'), 'Decline').click();
  await btn(part(page, 'repeat-group'), EMERGENCY.add).click();
  await check('editing');
  await btn(card, 'Save').click();
  await hook(page, 'section-card', HOOKS['section-card'].failed);
  await expect(card.getByRole('alert')).toHaveCount(1);
  await check('failed');
  await openParity(page);
  await openEdit(page);
  await btn(part(page, 'section-card'), 'Save').click();
  await hook(page, 'section-card', HOOKS['section-card'].changed);
  await expect(part(page, 'section-card').getByText(WR.changed, { exact: true })).toBeVisible();
  await check('changed elsewhere');

  // The design system examples rebuilt on /dev/parity (D-364.9): at least one per new part, none with a forbidden word or a red status.
  for (const slug of ['section-card', 'repeat-group', 'dated-history', 'request-card']) {
    const mirrors = page.locator(`section[data-parity^="${slug}|"]`);
    const n = await mirrors.count();
    if (!n) problems.push(`no /dev/parity section "${slug}|<example title>"`);
    for (let i = 0; i < n; i++) {
      const s = mirrors.nth(i);
      const key = await s.getAttribute('data-parity');
      const all = await s.evaluate((e) => (e as HTMLElement).innerText);
      if (FORBIDDEN.test(all)) problems.push(`${key}: says "${all.match(FORBIDDEN)![0]}"`);
      if (BAD_WORDS.test(all)) problems.push(`${key}: shows "${all.match(BAD_WORDS)![0]}"`);
      if (await s.locator('.pp-lozenge--danger').count()) problems.push(`${key}: a red status`);
    }
  }
  expect(problems).toEqual([]);
});
