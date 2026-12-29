import type { Locator, Page } from '@playwright/test';
import { expect } from './support/fixtures';
import { sideways } from './support/nh-380-page/team';
import { watchErrors } from './support/rec-ui/harness';
import { A, B, WHO, ask, getOne, oneOf, play, put, someone, standard as resetCall, statusOf } from './support/nh-470/world';
import { item } from './support/nh-458/world';
import {
  AT, BEFORE_DAY, COMPANY, FOLK, JOB, NAME, P, SAVER, TWO, W, box, button, card, date, day, dialog, heading, hrList, idOf, kept, main, now, openPage, pick, press, reach, saved, says, saysAt, sw, test, text, tick, who, wordsOf,
  type Desk, type Server,
} from './support/nh-470/page';

/**
 * NH-470 (HD-13) · Reply times and emails, Private matters and Open the help desk to staff: the pages (AC-16 to AC-20).
 * The server's own criteria are in nh-470.spec.ts. Spec: onboarding-cards/specs/NH-470.md. Choices where it is silent: cards/nh-470.md.
 *
 * The pages here talk to the real help desk function of this tree on a stand-in AWS (support/nh-470/page.ts), signed in as the Administrator.
 * Every test runs at both widths, so AC-20's "at 390 every action can be done" is every test below at 390.
 */
const wide = (page: Page): boolean => page.viewportSize()!.width >= 1000;
let errors: string[] = [];
test.beforeEach(({ page }) => { errors = watchErrors(page); });
test.afterEach(async ({ page, s }) => {
  if (test.info().status !== 'passed') return;
  expect(await sideways(page), 'nothing scrolls sideways').toBeLessThanOrEqual(0);
  expect(errors, 'no error in the browser').toEqual([]);
  expect(s?.strange ?? [], 'only the calls of the settings and the people search').toEqual([]);
});
const STD = { times: { reply_days: 2, working_days: ['MON', 'TUE', 'WED', 'THU', 'FRI'], remind_day_before: true }, emails: { received: true, replied: true, ask_back: true, closed: true }, keep: { closed_years: 3 } };
const PAGE = { welcome: 'Hello from the marked office.', after_send: 'We answer in {days}, by {date}.' };

// ================================================================ Reply times and emails
/** The reply time, drawn as a small box: a box to type in or a list to pick from (T-470.13). */
const within = (page: Page): Locator => main(page).getByLabel(W.times.within, { exact: true });
async function setWithin(page: Page, v: string): Promise<void> {
  const l = within(page);
  if ((await l.evaluate((e) => e.tagName)) === 'SELECT') await l.selectOption(v); else await l.fill(v);
}
const keep = (page: Page): Locator => main(page).getByRole('combobox', { name: W.keep.field, exact: true });
const picked = (l: Locator): Promise<string> => l.evaluate((e) => (e as HTMLSelectElement).selectedOptions[0]?.textContent?.trim() ?? '');
const saveButton = (page: Page): Locator => button(main(page), W.save);
const drawn = (page: Page): Promise<void> => expect(within(page), 'the settings are drawn').toBeVisible();
/** What stands in the four cards. */
async function screen(page: Page) {
  const days: boolean[] = [];
  for (const d of W.W1.days) days.push(await tick(main(page), d).isChecked());
  const mails: Record<string, boolean> = {};
  for (const [k, l] of Object.entries(W.emails.all)) mails[k] = await sw(main(page), l).isChecked();
  return {
    times: { reply_days: Number(await within(page).inputValue()), working_days: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].filter((_d, i) => days[i]), remind_day_before: await sw(main(page), W.times.remind).isChecked() },
    emails: mails, page: { welcome: await box(main(page), W.W2.welcome).inputValue(), after_send: await box(main(page), W.W2.after).inputValue() }, keep: { closed_years: Number((await picked(keep(page))).split(' ')[0]) },
  };
}

test('NH-470 AC-16 The four cards show the standard; "Save changes" sends only what changed, each with its own version, and the version line has no number', async ({ page, w, s }) => {
  await openPage(w, s, 'times', [...saved('EMAILS', { ...STD.emails, closed: false }, { older: [{ value: STD.emails }], by: 'sub-hr-a' }), ...saved('PAGE', PAGE)]);
  await drawn(page);
  expect(await screen(page), 'as saved, or the standard').toEqual({ ...STD, emails: { ...STD.emails, closed: false }, page: PAGE });
  for (const c of [W.times.card, W.emails.card, W.W2.card, W.keep.card, W.W4.card]) await expect(main(page).getByRole('heading', { name: c, exact: true }), c).toBeVisible();
  for (const t of [W.times.line, W.times.unit, W.emails.line, W.W2.hint, W.W3]) await expect(text(main(page), t).first(), t).toBeVisible();
  expect(await keep(page).locator('option').allInnerTexts(), 'one to ten years').toEqual(['1 year', ...Array.from({ length: 9 }, (_x, i) => `${i + 2} years`)]);
  if (wide(page)) await expect(main(page).getByRole('navigation', { name: /breadcrumb/i }).getByText(W.crumb, { exact: true })).toBeVisible();
  await expect(page, 'the tab title').toHaveTitle(`${W.times.title} · ${COMPANY}`);
  await expect(saveButton(page), 'nothing changed').toBeDisabled();
  // Changed and put back is not a change.
  await tick(main(page), 'Saturday').click(); await expect(saveButton(page)).toBeEnabled(); await tick(main(page), 'Saturday').click();
  await expect(saveButton(page), 'put back').toBeDisabled();
  await tick(main(page), 'Saturday').click(); await tick(main(page), 'Monday').click(); await setWithin(page, '5'); await sw(main(page), W.times.remind).click();
  await sw(main(page), W.emails.all.closed).click(); await sw(main(page), W.emails.all.replied).click(); await keep(page).selectOption({ label: '10 years' });
  await press(page, saveButton(page), W.save);
  await expect.poll(() => s.changes().length, { message: 'three saves' }).toBe(3);
  await expect(saveButton(page), 'saved').toBeDisabled();
  const times = { reply_days: 5, working_days: ['TUE', 'WED', 'THU', 'FRI', 'SAT'], remind_day_before: false };
  const emails = { received: true, replied: false, ask_back: true, closed: true };
  expect(s.changes().map((c) => [c.type, c.status, c.body.expected_version, { ...c.body.value, ...(c.type === 'times' ? { working_days: [...c.body.value.working_days].sort() } : {}) }]).sort(), 'not the words, which did not change')
    .toEqual([['emails', 200, 2, emails], ['keep', 200, 0, { closed_years: 10 }], ['times', 200, 0, { ...times, working_days: [...times.working_days].sort() }]]);
  await expect(text(main(page), `Saved by ${SAVER}, ${now()}`), 'the latest save').toBeVisible();
  await expect(text(main(page), W.live)).toBeVisible();
  await expect(main(page).getByText(/Version/), 'four settings: no one number').toHaveCount(0);
  await page.reload(); await drawn(page);
  expect(await screen(page), 'read again').toEqual({ times, emails, keep: { closed_years: 10 }, page: PAGE });
});

test('NH-470 AC-16 The saves go one after the other', async ({ page, w, s }) => {
  await openPage(w, s, 'times'); await drawn(page);
  let under = 0; let most = 0;
  s.next('PUT', /./, async () => { under += 1; most = Math.max(most, under); await new Promise((r) => setTimeout(r, 300)); under -= 1; }, 9);
  await setWithin(page, '7'); await sw(main(page), W.emails.all.received).click(); await box(main(page), W.W2.welcome).fill('Welcome, marked.'); await keep(page).selectOption({ label: '1 year' });
  await press(page, saveButton(page), W.save);
  await expect.poll(() => s.changes().filter((c) => c.status === 200).length, { timeout: 15_000 }).toBe(4);
  expect(most, 'never two at once').toBe(1);
  await expect(saveButton(page)).toBeDisabled();
  expect((await s.stored('PAGE')).value.welcome).toBe('Welcome, marked.');
});

test('NH-470 AC-16 What cannot be saved is said at its field and nothing is saved: no working day, empty or too long words, another word in brackets, a number outside 1 to 30', async ({ page, w, s }) => {
  await openPage(w, s, 'times', saved('PAGE', PAGE)); await drawn(page);
  const nothing = async (what: string) => {
    // The button may go off at this very moment: then there is nothing to press.
    if (await saveButton(page).isEnabled()) await saveButton(page).click({ timeout: 1_000 }).catch(() => undefined);
    await page.waitForTimeout(250);
    expect(s.changes().filter((c) => c.status === 200), `${what}: nothing is saved`).toEqual([]);
  };
  for (const d of W.W1.days.slice(0, 5)) await tick(main(page), d).click();
  await nothing('no day');
  await expect(text(main(page), W.W1.none).first(), 'no working day').toBeVisible();
  await tick(main(page), 'Sunday').click();
  await expect(text(main(page), W.W1.none)).toHaveCount(0);
  for (const [name, l] of [['welcome', box(main(page), W.W2.welcome)], ['after', box(main(page), W.W2.after)]] as const) {
    const [good, max] = name === 'welcome' ? [PAGE.welcome, 200] : [PAGE.after_send, 300];
    await l.fill('   '); await nothing(`${name}: empty`); await saysAt(main(page), l, W.required, `${name}: empty`);
    await l.fill('x'.repeat(max + 1)); await nothing(`${name}: too long`); await saysAt(main(page), l, W.tooLong, `${name}: too long`);
    await l.fill(good);
  }
  const after = box(main(page), W.W2.after);
  for (const odd of ['By {name}.', 'In {Days}.', 'In {}.']) { await after.fill(odd); await nothing(odd); await saysAt(main(page), after, W.W2.other, odd); }
  await after.fill('In {days}, so {days}, by {date}.');
  await expect(text(main(page), W.W2.other)).toHaveCount(0);
  if ((await within(page).evaluate((e) => e.tagName)) === 'SELECT') expect(await within(page).locator('option').allInnerTexts(), '1 to 30').toHaveLength(30);
  else for (const n of ['0', '31', '2.5', '']) { await setWithin(page, n); await nothing(`reply within "${n}"`); }
  await setWithin(page, '30');
  await press(page, saveButton(page), W.save);
  await expect(saveButton(page)).toBeDisabled();
  expect((await s.stored('TIMES')).value).toMatchObject({ reply_days: 30, working_days: ['SUN'] });
  expect((await s.stored('PAGE')).value.after_send).toBe('In {days}, so {days}, by {date}.');
});

test('NH-470 AC-16 One of four saves fails: the ones before it stay saved, the rest stay on the screen, and trying again sends only what is left', async ({ page, w, s }) => {
  await openPage(w, s, 'times'); await drawn(page);
  await setWithin(page, '9'); await sw(main(page), W.emails.all.received).click(); await box(main(page), W.W2.welcome).fill('Kept on the screen.'); await keep(page).selectOption({ label: '7 years' });
  let n = 0;
  s.next('PUT', /./, async () => { n += 1; if (n === 1) s.next('PUT', /./, 500); });
  await press(page, saveButton(page), W.save);
  await says(main(page), W.failed, 'the third or second save failed');
  await expect(saveButton(page)).toBeEnabled();
  const before = s.changes();
  expect(before.map((c) => c.status), 'one saved, one failed, no more sent').toEqual([200, 500]);
  const want = { times: { ...STD.times, reply_days: 9 }, emails: { ...STD.emails, received: false }, keep: { closed_years: 7 } };
  const seen = await screen(page);
  expect({ ...seen, page: undefined }, 'everything is still on the screen').toEqual({ ...want, page: undefined });
  expect(seen.page.welcome).toBe('Kept on the screen.');
  await saveButton(page).click();
  await expect.poll(() => s.changes().filter((c) => c.status === 200).length).toBe(4);
  await expect(saveButton(page)).toBeDisabled();
  await expect(text(main(page), W.failed), 'the message goes').toHaveCount(0);
  expect(s.changes().slice(2).map((c) => c.type), 'not the one that was saved').not.toContain(before[0]!.type);
  expect(new Set(s.changes().filter((c) => c.status === 200).map((c) => c.type)).size, 'each once').toBe(4);
});

test('NH-470 AC-16 Someone else changed one of the four: it is read again and said, and the other cards keep their changes', async ({ page, w, s }) => {
  await openPage(w, s, 'times', saved('TIMES', STD.times)); await drawn(page);
  await setWithin(page, '9'); await keep(page).selectOption({ label: '7 years' });
  expect(statusOf(await s.ask(put('times', 1, { ...STD.times, reply_days: 4 })))).toBe(200);
  await press(page, saveButton(page), W.save);
  await says(main(page), W.changed, 'somebody else saved');
  await expect(within(page), 'the latest').toHaveValue('4');
  expect(await picked(keep(page)), 'the other card keeps its change').toBe('7 years');
  if (await saveButton(page).isEnabled()) await saveButton(page).click({ timeout: 1_000 }).catch(() => undefined);
  await expect.poll(async () => (await s.stored('KEEP'))?.value.closed_years).toBe(7);
  expect((await s.stored('TIMES')).value.reply_days, 'theirs is not written over').toBe(4);
});

test('NH-470 AC-16 "Go back to the standard settings" asks first, and resets the four that were changed, nothing else', async ({ page, w, s }) => {
  const rows = [...saved('TIMES', { ...STD.times, reply_days: 9 }), ...saved('PAGE', PAGE), ...saved('PRIVATE', TWO, { confirmed: true }), ...saved('STAND_INS', { stand_ins: [{ away_id: 'hr-a', person_id: 'sizwe-a', from: day(-1), to: day(5), since: '2026-12-01T09:00:00.000Z', away_in_hr: true }] })];
  await openPage(w, s, 'times', rows); await drawn(page);
  await press(page, button(main(page), W.standard), W.standard);
  const d = dialog(page, W.standard);
  await expect(text(d, W.W6)).toBeVisible();
  await button(d, 'Cancel').click();
  await expect(d).toHaveCount(0);
  expect(s.changes(), 'cancel changes nothing').toEqual([]);
  await button(main(page), W.standard).click();
  await d.getByRole('button', { name: W.standard, exact: true }).click();
  await expect(d).toHaveCount(0);
  await expect(within(page)).toHaveValue('2');
  await expect(box(main(page), W.W2.welcome)).not.toHaveValue(PAGE.welcome);
  expect(s.changes().map((c) => [c.method, c.path, c.body.expected_version, c.status]).sort()).toEqual([['POST', '/settings/page/standard', 1, 200], ['POST', '/settings/times/standard', 1, 200]]);
  await expect(text(main(page), W.W4.line(NAME.sizwe, NAME.hr)), 'the stand-in stays').toBeVisible();
  // It fails: said, and what is there stays.
  await setWithin(page, '9'); await saveButton(page).click(); await expect(saveButton(page)).toBeDisabled();
  s.next('POST', /standard/, 500);
  await button(main(page), W.standard).click();
  await d.getByRole('button', { name: W.standard, exact: true }).click();
  await says(page.locator('main, [role="dialog"]'), W.failed, 'it failed');
  expect((await s.stored('TIMES')).value.reply_days).toBe(9);
});

test('NH-470 AC-16 The version line is the latest of the four, and the older versions stand under the four headings', async ({ page, w, s }) => {
  const by = (sub: string, at: string, n = 0) => ({ by: sub, at, older: Array.from({ length: n }, () => ({ value: STD.times, by: sub })) });
  await openPage(w, s, 'times', [
    ...saved('TIMES', STD.times, by('sub-admin-a', '2026-11-03T09:00:00.000Z', 59)), ...saved('EMAILS', STD.emails, by('sub-hr2-a', '2026-11-20T22:30:00.000Z')), ...saved('KEEP', STD.keep, by('sub-nobody-knows', '2026-10-02T09:00:00.000Z')),
  ]);
  await drawn(page);
  await expect(text(main(page), `Saved by ${NAME.hr2}, 21 Nov 2026`), 'by the day in South Africa').toBeVisible();
  await expect(main(page).getByText(/Saved by/)).toHaveCount(1);
  await press(page, button(main(page), W.older), W.older);
  const d = dialog(page);
  const all = async () => { for (let i = 0; i < 6 && !(await d.getByText(/Version 60(?!\d)/).count()); i++) await page.waitForTimeout(300); const more = d.getByRole('button').filter({ hasNotText: /^(Close|Cancel)?$/ }); while (await more.count()) { await more.last().click(); await page.waitForTimeout(400); } return d.innerText(); };
  let words = await all();
  const at = (t: string) => words.indexOf(t);
  for (const h of [W.times.card, W.emails.card, W.keep.card]) await expect(d.getByRole('heading', { name: h, exact: true }), h).toBeAttached();
  const lines = await d.locator('li, tr').allInnerTexts();
  expect(lines.filter((l) => /Version \d/.test(l)).length, 'sixty, one and one').toBe(62);
  expect(lines.filter((l) => /Version 1(?!\d)/.test(l)).length, 'each setting has its own numbers').toBe(3);
  expect(lines.some((l) => l.includes(`Saved by ${NAME.hr2}, 21 Nov 2026`))).toBe(true);
  expect(words, 'a saver with no name has no odd word').not.toMatch(/sub-|null|undefined/);
  expect(at(W.times.card), 'under its own heading').toBeLessThan(at('Version 60'));
  await expect(d.getByRole('button', { name: /restore|put|use|back to/i })).toHaveCount(0);
  await page.keyboard.press('Escape'); await expect(d).toHaveCount(0);
  s.next('GET', /versions$/, 500);
  await button(main(page), W.older).click();
  await expect(text(d, W.wrong), 'a list that could not be read').toBeVisible();
  await button(d, W.again).click();
  await expect(d.getByText(/Version 60(?!\d)/).first()).toBeAttached();
  words = await all(); expect(words).toContain('Version 1');
  expect(s.changes(), 'looking saves nothing').toEqual([]);
});

test('NH-470 AC-16 Nothing saved yet: no version line. A page that cannot be read: the heading, "Something went wrong" and "Try again"; and the notice while the private people wait for a confirm', async ({ page, w, s }) => {
  await openPage(w, s, 'times'); await drawn(page);
  await expect(main(page).getByText(/Saved by|Version/)).toHaveCount(0);
  await expect(text(main(page), W.live)).toHaveCount(0);
  await expect(button(main(page), W.older)).toHaveCount(0);
  await expect(text(main(page), W.W7.elsewhere), 'closed, nobody named').toHaveCount(0);
  s.next('GET', /settings/, 500, 99);
  await page.reload();
  await expect(heading(page)).toHaveText(W.times.title);
  await expect(text(main(page), W.wrong)).toBeVisible();
  await expect(saveButton(page).and(page.locator(':enabled')), 'nothing to save over').toHaveCount(0);
  s.mend();
  await button(main(page), W.again).click();
  await drawn(page);
  await expect(text(main(page), W.wrong)).toHaveCount(0);
  await s.change({ put: { help_desk: [...saved('OPEN', { open: true }), ...saved('PRIVATE', TWO)] } });
  await page.reload();
  await expect(text(main(page), W.W7.elsewhere), 'open, and not confirmed').toBeVisible();
  await s.change({ put: { help_desk: saved('PRIVATE', TWO, { confirmed: true }) } });
  await page.reload(); await drawn(page);
  await expect(text(main(page), W.W7.elsewhere), 'confirmed').toHaveCount(0);
});

// ================================================================ AC-17: stand-ins
const entry = (away: string, by: string, from: number, to: number) => ({ away_id: idOf(away), person_id: idOf(by), from: day(from), to: day(to), since: '2026-11-01T09:00:00.000Z', away_in_hr: away === NAME.hr || away === NAME.hr2 });
const standIns = (...e: unknown[]) => saved('STAND_INS', { stand_ins: e });
/** One line of the list: the smallest box with both names and the dates. */
const line = (page: Page, by: string, away: string): Locator => main(page).locator('li, tr, [role="listitem"]').filter({ hasText: W.W4.line(by, away) });
const plain = (v: any) => v.stand_ins.map((x: any) => [x.away_id, x.person_id, x.from, x.to]);
async function fill(page: Page, d: Locator, away: string | null, by: string | null, from: string | null, to: string | null): Promise<void> {
  if (away) await pick(page, d, W.W4.away, away);
  if (by) await pick(page, d, W.W4.by, by);
  if (from) await date(d, W.W4.from, from);
  if (to) await date(d, W.W4.to, to);
}

test('NH-470 AC-17 The list: who stands in for whom, the dates, "On now" only for one that holds today, ended ones left out', async ({ page, w, s }) => {
  await openPage(w, s, 'times', standIns(entry(NAME.hr, NAME.sizwe, -2, 2), entry(NAME.hr2, NAME.zanele, 3, 9), entry(NAME.zanele, NAME.sizwe, -9, -2), entry(NAME.hr2, NAME.sizwe, 0, 0)));
  await drawn(page);
  const first = line(page, NAME.sizwe, NAME.hr);
  await expect(first).toBeVisible();
  for (const d of [day(-2), day(2)]) await expect(first).toContainText(wordsOf(d));
  await expect(text(first, W.W4.now)).toBeVisible();
  await expect(text(line(page, NAME.sizwe, NAME.hr2), W.W4.now), 'today alone').toBeVisible();
  await expect(line(page, NAME.zanele, NAME.hr2)).toBeVisible();
  await expect(text(line(page, NAME.zanele, NAME.hr2), W.W4.now), 'not yet').toHaveCount(0);
  await expect(line(page, NAME.sizwe, NAME.zanele), 'ended').toHaveCount(0);
  await expect(text(main(page), W.W4.none)).toHaveCount(0);
  await s.change({ put: { help_desk: standIns(entry(NAME.zanele, NAME.sizwe, -9, -2)) } });
  await page.reload(); await drawn(page);
  await expect(text(main(page), W.W4.none), 'only ended ones').toBeVisible();
});

test('NH-470 AC-17 The day turns at midnight in South Africa, not by UTC', async ({ page, w, s }) => {
  await openPage(w, s, 'times', standIns(entry(NAME.hr, NAME.sizwe, 0, 3), entry(NAME.hr2, NAME.zanele, -5, -1))); await drawn(page);
  // Half past midnight this morning in South Africa: still yesterday by UTC.
  await page.clock.setFixedTime(new Date(Date.parse(`${day()}T00:00:00Z`) - 90 * 60_000));
  await page.reload(); await drawn(page);
  await expect(text(line(page, NAME.sizwe, NAME.hr), W.W4.now)).toBeVisible();
  await expect(line(page, NAME.zanele, NAME.hr2), 'ended at midnight').toHaveCount(0);
});

test('NH-470 AC-17 Add a stand-in: it saves by itself, keeps the others, leaves out those that ended more than 30 days ago, and touches no unsaved change', async ({ page, w, s }) => {
  const [running, ended, old] = [entry(NAME.hr2, NAME.zanele, -3, 20), entry(NAME.hr2, NAME.zanele, -20, -10), entry(NAME.hr2, NAME.sizwe, -60, -40)];
  await openPage(w, s, 'times', standIns(running, ended, old)); await drawn(page);
  await setWithin(page, '8');
  await press(page, button(main(page), W.W4.add), W.W4.add);
  const d = dialog(page, W.W4.add);
  await expect(text(d, W.W5.hint)).toBeVisible();
  await expect(d.getByRole('button', { name: 'Remove' }), 'nothing to remove yet').toHaveCount(0);
  await fill(page, d, NAME.hr, NAME.sizwe, day(1), day(4));
  await button(d, 'Save').click();
  await expect(d).toHaveCount(0);
  await expect(line(page, NAME.sizwe, NAME.hr)).toBeVisible();
  expect(s.changes().map((c) => [c.method, c.path, c.body.expected_version, c.status]), 'one save').toEqual([['PUT', '/settings/stand-ins', 1, 200]]);
  expect(plain((await s.stored('STAND_INS')).value).sort()).toEqual([plain({ stand_ins: [running] })[0], plain({ stand_ins: [ended] })[0], ['hr-a', 'sizwe-a', day(1), day(4)]].sort());
  await expect(within(page), 'the reply time waits for "Save changes"').toHaveValue('8');
  await expect(saveButton(page)).toBeEnabled();
  // Cancel and close leave everything as it is.
  await button(main(page), W.W4.add).click();
  await expect(who(d, W.W4.away), 'a fresh drawer').toHaveValue('');
  await fill(page, d, NAME.zanele, null, null, null);
  await button(d, 'Cancel').click(); await expect(d).toHaveCount(0);
  expect(s.changes()).toHaveLength(1);
});

test('NH-470 AC-17 Each message stands at its field: two different people, the dates, days somebody already stands in, not signed in, nothing chosen; other refusals say it could not be saved', async ({ page, w, s }) => {
  await openPage(w, s, 'times', standIns(entry(NAME.hr, NAME.zanele, 10, 12))); await drawn(page);
  await button(main(page), W.W4.add).click();
  const d = dialog(page, W.W4.add);
  const stays = async (what: string) => { await expect(d, `${what}: the drawer stays`).toBeVisible(); expect(s.changes().filter((c) => c.status === 200), `${what}: nothing saved`).toEqual([]); };
  await button(d, 'Save').click();
  await saysAt(d, who(d, W.W4.away), W.required, 'nobody chosen'); await stays('empty');
  await fill(page, d, NAME.hr, NAME.hr, day(1), day(4));
  await button(d, 'Save').click();
  await saysAt(d, who(d, W.W4.by), W.W5.two, 'the same person'); await stays('the same person');
  await pick(page, d, W.W4.by, NAME.sizwe);
  const dates = async (from: string, to: string, what: string) => {
    await date(d, W.W4.from, from); await date(d, W.W4.to, to); await button(d, 'Save').click();
    await expect(text(d, W.W5.dates).first(), what).toBeVisible();
    const said = await Promise.all([W.W4.from, W.W4.to].map((f) => box(d, f).evaluate((e) => (e.getAttribute('aria-describedby') ?? '').split(' ').map((i) => document.getElementById(i)?.textContent ?? '').join(' '))));
    expect(said.some((x) => x.includes(W.W5.dates)), `${what}: said with a date`).toBe(true);
    await stays(what);
  };
  await dates(day(4), day(1), 'the last day before the first'); await dates(day(-9), day(-2), 'already over'); await dates(day(1), day(400), 'longer than a year');
  await date(d, W.W4.from, day(5)); await date(d, W.W4.to, day(10)); await button(d, 'Save').click();
  await expect(text(d, W.W5.overlap).first(), 'one day in common').toBeVisible(); await stays('overlap');
  // Someone who lost their sign-in after they were found.
  await date(d, W.W4.to, day(9));
  await s.change({ put: { core_people: [someone(A, 'sizwe-a', { first_name: 'Sizwe', last_name: 'Khoza', sub: '' })] } });
  await button(d, 'Save').click();
  await saysAt(d, who(d, W.W4.by), W.notSigned, 'no sign-in'); await stays('no sign-in');
  await s.change({ put: { core_people: [someone(A, 'sizwe-a', { first_name: 'Sizwe', last_name: 'Khoza', status: 'LEFT' })] } });
  await button(d, 'Save').click();
  await says(d, W.failed, 'someone who left has no words of its own'); await stays('left');
  await s.change({ put: { core_people: FOLK } });
  s.next('PUT', /stand-ins/, 'offline');
  await button(d, 'Save').click(); await says(d, W.failed, 'no connection'); await stays('offline');
  await button(d, 'Save').click(); await expect(d).toHaveCount(0);
  await expect(line(page, NAME.sizwe, NAME.hr)).toBeVisible();
});

test('NH-470 AC-17 Change one, remove one; someone else saved first: said, with the latest', async ({ page, w, s }) => {
  // The third is for the same away person as the second: it stays when the second goes.
  const [a, b, c] = [entry(NAME.hr, NAME.sizwe, -2, 2), entry(NAME.hr2, NAME.zanele, 3, 9), entry(NAME.hr2, NAME.sizwe, 20, 22)];
  const third = ['hr2-a', 'sizwe-a', day(20), day(22)];
  await openPage(w, s, 'times', standIns(a, b, c)); await drawn(page);
  const opens = async (by: string, away: string) => { const l = line(page, by, away); await press(page, l.getByRole('button').or(l.getByRole('link')).first(), 'the entry'); const d = dialog(page); await expect(d).toBeVisible(); return d; };
  let d = await opens(NAME.sizwe, NAME.hr);
  await expect(who(d, W.W4.away)).toHaveValue(new RegExp(NAME.hr)); await expect(who(d, W.W4.by)).toHaveValue(new RegExp(NAME.sizwe));
  await expect(box(d, W.W4.from)).toHaveValue(wordsOf(day(-2))); await expect(box(d, W.W4.to)).toHaveValue(wordsOf(day(2)));
  await date(d, W.W4.to, day(6)); await button(d, 'Save').click(); await expect(d).toHaveCount(0);
  await expect(line(page, NAME.sizwe, NAME.hr)).toContainText(wordsOf(day(6)));
  let v = (await s.stored('STAND_INS')).value;
  expect(plain(v).sort(), 'changed in its place, the other kept').toEqual([['hr-a', 'sizwe-a', day(-2), day(6)], third, ['hr2-a', 'zanele-a', day(3), day(9)]]);
  expect(v.stand_ins.find((x: any) => x.away_id === 'hr-a').since, 'the same entry to the server').toBe(a.since);
  d = await opens(NAME.zanele, NAME.hr2);
  await press(page, d.getByRole('button', { name: 'Remove', exact: true }), 'Remove'); await expect(d).toHaveCount(0);
  await expect(line(page, NAME.zanele, NAME.hr2)).toHaveCount(0);
  expect(plain((await s.stored('STAND_INS')).value).sort(), 'only that one').toEqual([['hr-a', 'sizwe-a', day(-2), day(6)], third]);
  // Somebody else takes it off and puts another on, just before this save.
  d = await opens(NAME.sizwe, NAME.hr);
  await date(d, W.W4.to, day(7));
  expect(statusOf(await s.ask(put('stand-ins', 3, { stand_ins: [{ away_id: 'zanele-a', person_id: 'hr2-a', from: day(0), to: day(1) }] })))).toBe(200);
  await button(d, 'Save').click();
  await says(page.locator('main, [role="dialog"]'), W.changed, 'somebody else saved');
  if (await dialog(page).count()) await page.keyboard.press('Escape');
  await expect(line(page, NAME.hr2, NAME.zanele), 'the latest').toBeVisible();
  await expect(line(page, NAME.sizwe, NAME.hr)).toHaveCount(0);
  expect(plain((await s.stored('STAND_INS')).value), 'theirs is not written over').toEqual([['zanele-a', 'hr2-a', day(0), day(1)]]);
});

// ================================================================ AC-18: Private matters
const two = (page: Page): Locator => card(page, W.private.card);
/** The phone box of the first or the second person. */
const phone = (page: Page, i: 0 | 1): Locator => main(page).getByRole('textbox', { name: /Phone/ }).nth(i);
const settled = (page: Page): Promise<void> => expect(who(main(page), W.private.first), 'the two people are drawn').toBeVisible();
const confirmButton = (page: Page): Locator => button(main(page), W.W7.confirm);

test('NH-470 AC-18 Choose two people and save: the page shows who is not in HR and the address the server kept, then asks to check and confirm them', async ({ page, w, s }) => {
  await openPage(w, s, 'private'); await settled(page);
  await expect(page, 'the tab title').toHaveTitle(`${W.private.title} · ${COMPANY}`);
  if (wide(page)) await expect(main(page).getByRole('navigation', { name: /breadcrumb/i }).getByText(W.crumb, { exact: true })).toBeVisible();
  for (const t of [W.private.line, W.private.hint, W.W14.seen]) await expect(text(main(page), t), t).toBeVisible();
  await expect(saveButton(page), 'nothing changed').toBeDisabled();
  await expect(confirmButton(page).and(page.locator(':enabled')), 'nobody to confirm').toHaveCount(0);
  await pick(page, main(page), W.private.first, NAME.hr); await phone(page, 0).fill('082 555 0134');
  await pick(page, main(page), W.private.second, NAME.zanele); await phone(page, 1).fill('+27 82 555 0178');
  await expect(who(main(page), W.private.second), 'the name and the job').toHaveValue(`${NAME.zanele}, ${JOB[NAME.zanele]}`);
  await expect(text(main(page), W.private.not(NAME.zanele)), 'the page does not guess it').toHaveCount(0);
  await press(page, saveButton(page), W.save);
  await expect(text(main(page), W.private.not(NAME.zanele)), 'the server says so').toBeVisible();
  await expect(text(main(page), W.private.not(NAME.hr))).toHaveCount(0);
  await expect(text(main(page), 'hr-a@nh458.example')).toBeVisible();
  await expect(text(main(page), W.W14.none), 'someone with no address').toHaveCount(1);
  expect(s.puts('private').map((b) => [b.expected_version, b.value.outside_route, b.value.people.map((p: any) => [p.person_id, p.phone])])).toEqual([[0, true, [['hr-a', '082 555 0134'], ['zanele-a', '+27 82 555 0178']]]]);
  await expect(text(main(page), W.W7.check)).toBeVisible();
  await expect(main(page).getByText(/^Confirmed by/)).toHaveCount(0);
  await press(page, confirmButton(page), W.W7.confirm);
  await expect(text(main(page), W.W7.by(SAVER, now()))).toBeVisible();
  await expect(text(main(page), W.W7.check), 'nothing left to check').toHaveCount(0);
  await expect(confirmButton(page)).toHaveCount(0);
  expect(s.sent('POST', '/settings/private/confirm').map((c) => [c.body.expected_version, c.status])).toEqual([[1, 200]]);
  // Two outside HR: the first of them. A change after the confirm asks again.
  await pick(page, main(page), W.private.first, NAME.sizwe);
  await press(page, saveButton(page), W.save);
  await expect(text(main(page), W.private.not(NAME.sizwe))).toBeVisible();
  await expect(main(page).getByText(/ is not in HR$/)).toHaveCount(1);
  await expect(text(main(page), W.W7.check), 'confirmed no more').toBeVisible();
  await expect(main(page).getByText(/^Confirmed by/)).toHaveCount(0);
});

test('NH-470 AC-18 "Confirm" is off while something is not saved and with fewer than two people; one person can be saved', async ({ page, w, s }) => {
  await openPage(w, s, 'private', saved('PRIVATE', TWO)); await settled(page);
  await expect(confirmButton(page)).toBeEnabled();
  await expect(who(main(page), W.private.first), 'as saved').toHaveValue(`${NAME.hr}, ${JOB[NAME.hr]}`);
  await expect(phone(page, 1)).toHaveValue('082 555 0134');
  const change = async (what: string, doIt: () => Promise<unknown>, undo: () => Promise<unknown>) => { await doIt(); await expect(confirmButton(page).and(page.locator(':enabled')), what).toHaveCount(0); await expect(saveButton(page), what).toBeEnabled(); await undo(); await expect(confirmButton(page), `${what}, put back`).toBeEnabled(); };
  await change('a phone', () => phone(page, 1).fill('082 555 0199'), () => phone(page, 1).fill('082 555 0134'));
  await change('the switch', () => sw(main(page), W.W8).click(), () => sw(main(page), W.W8).click());
  await change('a person', () => pick(page, main(page), W.private.second, NAME.zanele), () => pick(page, main(page), W.private.second, NAME.sizwe));
  await s.change({ put: { help_desk: saved('PRIVATE', { people: [kept(NAME.sizwe, { job_title: 'HR systems clerk' })], outside_route: false }) } });
  await page.reload(); await settled(page);
  await expect(confirmButton(page).and(page.locator(':enabled')), 'one person').toHaveCount(0);
  await expect(text(main(page), W.private.not(NAME.sizwe)), 'by the server\'s word, not by the job').toBeVisible();
  await expect(sw(main(page), W.W8), 'as saved').not.toBeChecked();
  await phone(page, 0).fill('0825550199'); await press(page, saveButton(page), W.save);
  await expect(saveButton(page)).toBeDisabled();
  expect((await s.stored('PRIVATE')).value.people.map((p: any) => [p.person_id, p.phone]), 'one person saves while closed').toEqual([['sizwe-a', '0825550199']]);
});

test('NH-470 AC-18 Each message at its field: phone, the same person, one outside HR, someone who can no longer be one of the two, no sign-in, and fewer than two while open', async ({ page, w, s }) => {
  await openPage(w, s, 'private', saved('PRIVATE', TWO)); await settled(page);
  const save = async () => { await saveButton(page).click(); };
  const nothing = async (what: string) => expect((await s.stored('PRIVATE')).version, `${what}: nothing saved`).toBe(1);
  for (const [v, words] of [['', W.required], ['082 555 01AB', W.phone], ['1234', W.phone], ['082-555-0134', W.phone]] as const) { await phone(page, 1).fill(v); await save(); await saysAt(two(page), phone(page, 1), words, `phone "${v}"`); await nothing(v); }
  await phone(page, 1).fill('082 555 0134');
  const second = who(main(page), W.private.second);
  await pick(page, main(page), W.private.second, NAME.hr); await save();
  await expect(text(two(page), W.W9.two).first(), 'the same person').toBeVisible(); await expect(second).toHaveAccessibleDescription(new RegExp(W.W9.two)); await nothing('the same person');
  await pick(page, main(page), W.private.second, NAME.hr2); await save();
  await says(main(page), W.W9.outside, 'both in HR'); await nothing('both in HR');
  await pick(page, main(page), W.private.second, NAME.sizwe); await phone(page, 1).fill('082 555 0135');
  await s.change({ put: { core_people: [someone(A, 'sizwe-a', { first_name: 'Sizwe', last_name: 'Khoza', status: 'LEFT' })] } });
  await save();
  await saysAt(two(page), second, W.W9.gone(NAME.sizwe), 'left'); await nothing('left');
  await s.change({ put: { core_people: [someone(A, 'sizwe-a', { first_name: 'Sizwe', last_name: 'Khoza', sub: '' })] } });
  await save();
  await saysAt(two(page), second, W.notSigned, 'no sign-in'); await nothing('no sign-in');
  // Someone who never signed in cannot be chosen.
  await second.fill(''); await second.pressSequentially('Sinen');
  await expect(page.getByRole('option').filter({ hasText: NAME.sine })).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  await s.change({ put: { core_people: FOLK, help_desk: [...saved('OPEN', { open: true }), ...saved('PRIVATE', { people: [kept(NAME.sizwe)], outside_route: true })] } });
  await page.reload(); await settled(page);
  await phone(page, 0).fill('082 555 0136'); await save();
  await says(main(page), W.W9.need, 'one person while it is open'); await nothing('one while open');
});

test('NH-470 AC-18 A refused confirm shows the same messages; someone else saved first; a save, a confirm or a read that fails', async ({ page, w, s }) => {
  await openPage(w, s, 'private', saved('PRIVATE', TWO)); await settled(page);
  await s.change({ users: hrList({ 'sizwe-a': 'in' }) });
  await press(page, confirmButton(page), W.W7.confirm);
  await says(main(page), W.W9.outside, 'the outside one joined HR');
  await s.change({ users: hrList(), put: { core_people: [someone(A, 'sizwe-a', { first_name: 'Sizwe', last_name: 'Khoza', status: 'LEFT' })] } });
  await confirmButton(page).click();
  await saysAt(two(page), who(main(page), W.private.second), W.W9.gone(NAME.sizwe), 'one left');
  await s.change({ put: { core_people: FOLK } });
  s.next('POST', /confirm/, 500);
  await confirmButton(page).click(); await says(main(page), W.failed, 'the confirm failed');
  // Saved while this page was on the screen: what is confirmed is what the person saw, never the newest there is.
  expect(statusOf(await s.ask(put('private', 1, { people: [{ person_id: 'hr2-a', phone: '083 555 0100' }, { person_id: 'zanele-a', phone: '083 555 0101' }], outside_route: true })))).toBe(200);
  await confirmButton(page).click();
  await says(main(page), W.changed, 'somebody else saved');
  await expect(who(main(page), W.private.first), 'the latest').toHaveValue(`${NAME.hr2}, ${JOB[NAME.hr2]}`);
  expect((await s.stored('PRIVATE')).confirmed, 'what nobody looked at is not confirmed').toBeUndefined();
  // The same for a save: somebody else's list is never written over.
  await phone(page, 0).fill('085 555 0100');
  expect(statusOf(await s.ask(put('private', 2, { people: [{ person_id: 'hr2-a', phone: '086 555 0100' }, { person_id: 'sizwe-a', phone: '086 555 0101' }], outside_route: true })))).toBe(200);
  await saveButton(page).click(); await says(main(page), W.changed, 'somebody else saved the two');
  await expect(phone(page, 0), 'theirs').toHaveValue('086 555 0100');
  expect((await s.stored('PRIVATE')).version, 'nothing written over it').toBe(3);
  await phone(page, 0).fill('084 555 0100');
  s.next('PUT', /private/, 'offline');
  await saveButton(page).click(); await says(main(page), W.failed, 'the save failed');
  await expect(phone(page, 0), 'the change is still here').toHaveValue('084 555 0100');
  await saveButton(page).click(); await expect(saveButton(page)).toBeDisabled();
  expect((await s.stored('PRIVATE')).value.people[0].phone).toBe('084 555 0100');
  s.next('GET', /settings/, 500, 99);
  await page.reload();
  await expect(heading(page)).toHaveText(W.private.title); await expect(text(main(page), W.wrong)).toBeVisible();
  await expect(saveButton(page).and(page.locator(':enabled')), 'nothing to save over').toHaveCount(0);
  s.mend(); await button(main(page), W.again).click(); await settled(page);
  await expect(who(main(page), W.private.first)).toHaveValue(new RegExp(NAME.hr2));
});

test('NH-470 AC-18 Someone outside the company: fixed words and a switch in South Africa, and no such card elsewhere', async ({ page, w, s }) => {
  await openPage(w, s, 'private', saved('PRIVATE', TWO, { confirmed: true })); await settled(page);
  const c = card(page, W.private.outside);
  for (const t of ['Name', 'CCMA', 'Website', 'www.ccma.org.za']) await expect(text(c, t), t).toBeVisible();
  await expect(c.getByRole('textbox'), 'nothing to type').toHaveCount(0);
  await expect(sw(c, W.W8)).toBeChecked();
  await press(page, sw(c, W.W8), W.W8); await saveButton(page).click(); await expect(saveButton(page)).toBeDisabled();
  expect((await s.stored('PRIVATE')).value.outside_route).toBe(false);
});
test('NH-470 AC-18 A company outside South Africa: no card for someone outside, and its two people save', async ({ page, w, s }) => {
  await openPage(w, s, 'private', [], { country: 'ZW' }); await settled(page);
  await expect(text(main(page), W.private.outside)).toHaveCount(0); await expect(main(page).getByText(/CCMA/i)).toHaveCount(0); await expect(sw(main(page), W.W8)).toHaveCount(0);
  await pick(page, main(page), W.private.first, NAME.hr); await phone(page, 0).fill('082 555 0134'); await pick(page, main(page), W.private.second, NAME.sizwe); await phone(page, 1).fill('082 555 0178');
  await saveButton(page).click();
  await expect(text(main(page), W.private.not(NAME.sizwe))).toBeVisible();
  expect((await s.stored('PRIVATE')).value.outside_route).toBe(false);
});

// ================================================================ AC-19: Open the help desk to staff
const RIGHT = saved('PRIVATE', TWO, { confirmed: true });
const answer = item(A, 'i-1', 'PUBLISHED').map((x) => ({ ...x, confirmed_at: '2026-12-02T09:00:00.000Z', confirmed_by: 'sub-hr2-a', confirmed_by_name: NAME.hr2 }));
const question = ask('q-1', 'pay', '2026-12-02T09:00:00.000Z', { asker: 'sizwe-a' });
/** 13 with an email address (3 never signed in), 2 without. */
const COUNTED = { only: true, folk: [...FOLK, ...Array.from({ length: 6 }, (_x, i) => someone(A, `m${i}-a`)), ...['n1-a', 'n2-a'].map((i) => someone(A, i, { sub: '' })), someone(A, 'paper-a', { sub: '', work_email: undefined }), someone(A, 'left-a', { status: 'LEFT' }), someone(B, 'm9-b')] };
const topicsRow = async (s: Server) => (await s.stored('TOPICS')).value.topics;
const list = (page: Page): Locator => main(page).getByRole('list', { name: W.open.card, exact: true });
const row = (page: Page, label: string): Locator => list(page).getByRole('listitem').filter({ hasText: label });
const openAll = (page: Page): Locator => button(main(page), W.open.all);
const count = (page: Page, n: number): Promise<void> => expect(text(main(page), W.open.count(n)).first(), `${n} of 5 ready`).toBeVisible();

test('NH-470 AC-19 Closed: the five rows with who did them, a link where one is not done, "These are right", the counts, and nothing opens before all five', async ({ page, w, s }) => {
  await openPage(w, s, 'open', [...RIGHT, ...answer, ...question], COUNTED);
  await count(page, 4);
  await expect(page, 'the tab title').toHaveTitle(`${W.open.title} · ${COMPANY}`);
  await expect(main(page).getByRole('navigation', { name: /breadcrumb/i }), 'none is drawn').toHaveCount(0);
  await expect(text(main(page), W.open.line)).toBeVisible();
  await expect(list(page).getByRole('listitem')).toHaveCount(5);
  const all = (await list(page).getByRole('listitem').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
  const n = Number(/Check the (\d+) topics/.exec(all[0]!)?.[1]);
  W.open.rows(n).forEach((label, i) => expect(all[i], `row ${i + 1}`).toContain(label));
  expect([all[2]!.includes(SAVER), all[3]!.includes(NAME.hr2)], 'who confirmed the two people, who confirmed the answer').toEqual([true, true]);
  expect(all[4], 'the test question names nobody').toBe(W.open.rows(n)[4]);
  await expect(row(page, W.open.rows(n)[0]!).getByRole('link', { name: W.open.rows(n)[0]!, exact: true })).toHaveAttribute('href', '/help-desk/settings/topics');
  await expect(list(page).getByRole('link'), 'only the row that is not done').toHaveCount(1);
  // sine and the two new ones have an address and no sign-in; zanele and the one on paper have none.
  await expect(text(main(page), '13 employees will see Ask HR')).toBeVisible(); await expect(text(main(page), W.W11(3))).toBeVisible();
  await expect(text(main(page), '2 have no email address, so they cannot sign in yet.')).toBeVisible();
  await expect(openAll(page), 'four of five').toBeDisabled();
  s.next('PUT', /topics/, 500);
  await press(page, button(row(page, W.open.rows(n)[0]!), W.W10), W.W10);
  await says(main(page), W.failed, '"These are right" could not be saved'); await count(page, 4);
  await press(page, button(row(page, W.open.rows(n)[0]!), W.W10), W.W10);
  await count(page, 5);
  expect(s.changes().filter((c) => c.status !== 500).map((c) => [c.method, c.path, c.body.expected_version, c.status]), 'the ordinary save').toEqual([['PUT', '/settings/topics', 0, 200]]);
  const kept_ = await topicsRow(s);
  expect(statusOf(await s.ask(resetCall('topics', 1)))).toBe(200);
  const strip = (l: any[]) => l.map(({ hr_since: _h, ...t }) => t);
  expect(strip(kept_), 'the standard topics, unchanged').toEqual(strip(await topicsRow(s)));
  await expect(button(main(page), W.W10)).toHaveCount(0);
  await expect(list(page).getByRole('link')).toHaveCount(0);
  await expect(row(page, W.open.rows(n)[0]!)).toContainText(SAVER);
  await press(page, openAll(page), W.open.all);
  await expect(text(main(page), W.W13.open), 'at once, with no second question').toBeVisible();
  await expect(text(main(page), W.W13.by(SAVER, now()))).toBeVisible();
  expect(s.sent('POST', '/settings/open').map((c) => [c.body, c.status])).toEqual([[{ expected_version: 0, open: true }, 200]]);
  await expect(list(page)).toHaveCount(0); await expect(main(page).getByText(/will see Ask HR|have no email|has no email/)).toHaveCount(0); await expect(openAll(page)).toHaveCount(0);
});

test('NH-470 AC-19 A new company: every row is a link to where it is done; with 0 a line is left out, 1 is worded as one; an Administrator who has no other role cannot send the test question', async ({ page, w, s }) => {
  const alone = { only: true, folk: [FOLK[0]!, FOLK[4]!] };
  await openPage(w, s, 'open', [], { ...alone, users: hrList({ 'hr-a': 'out', 'hr2-a': 'out', 'hradmin-a': 'out' }) });
  await count(page, 0);
  expect(await list(page).getByRole('link').evaluateAll((as) => as.map((a) => a.getAttribute('href')))).toEqual(['/help-desk/settings/topics', '/help-desk/settings/topics', '/help-desk/settings/private', '/help-desk/answers', '/ask-hr/new']);
  await expect(text(main(page), '1 employee will see Ask HR')).toBeVisible();
  await expect(text(main(page), '1 has no email address, so they cannot sign in yet.')).toBeVisible();
  await expect(main(page).getByText(/not signed in/), 'none').toHaveCount(0);
  await expect(text(main(page), W.W12)).toBeVisible();
  await expect(button(main(page), W.open.test).or(main(page).getByRole('link', { name: W.open.test, exact: true }))).toHaveCount(0);
  for (const words of [W.W7.elsewhere, W.W9.outside, W.W9.need]) await expect(text(main(page), words), 'nobody was named').toHaveCount(0);
  await list(page).getByRole('link').nth(2).click();
  await expect(page).toHaveURL(AT.private); await expect(heading(page)).toHaveText(W.private.title);
  await s.change({ put: { core_people: [someone(A, 'fresh-a', { sub: '' }), someone(A, 'zanele-a', { first_name: 'Zanele', last_name: 'Mthembu' })] } });
  await page.goto(AT.open);
  await expect(text(main(page), '3 employees will see Ask HR')).toBeVisible(); await expect(text(main(page), W.W11(1))).toBeVisible();
  await expect(main(page).getByText(/no email address/)).toHaveCount(0);
});
test('NH-470 AC-19 An Administrator who also manages people can send the test question', async ({ page, w, s }) => {
  await openPage(w, s, 'open', [], { as: P.adminManager });
  await expect(text(main(page), W.W12)).toHaveCount(0);
  const b = button(main(page), W.open.test).or(main(page).getByRole('link', { name: W.open.test, exact: true }));
  await press(page, b, W.open.test);
  await expect(page).toHaveURL('/ask-hr/new');
});

test('NH-470 AC-19 The private people need attention: the line that fits, closed and open', async ({ page, w, s }) => {
  // child lock nh-470.2 (29 Dec 2026, HD-15 step A): somebody who left or came to HR has a notice of their own on top (NH-472, 4), and the line that said the
  // same here is left out. The row, its link, the count and the button are as before.
  const told = [`${NAME.sizwe} is now in HR`, `${NAME.sizwe} has left`];
  const cases: [string, Desk, Parameters<Server['change']>[0], string][] = [
    ['nobody confirmed', saved('PRIVATE', TWO), {}, W.W7.elsewhere], ['both in HR now', RIGHT, { users: hrList({ 'sizwe-a': 'in' }) }, told[0]!],
    ['one left', RIGHT, { put: { core_people: [someone(A, 'sizwe-a', { first_name: 'Sizwe', last_name: 'Khoza', status: 'LEFT' })] } }, told[1]!],
  ];
  await openPage(w, s, 'open', [...RIGHT, ...answer, ...question, ...saved('TOPICS', (await stdTopics()))]);
  await count(page, 5);
  for (const open of [false, true]) {
    for (const [what, rows, change, words] of cases) {
      await s.change({ users: hrList(), ...change, put: { core_people: FOLK, ...change.put, help_desk: [...rows, ...saved('OPEN', { open })] } });
      // The rows of the people go in one after the other: whoever left is written last.
      if (change.put) await s.change(change);
      await page.reload();
      await expect(open || told.includes(words) ? text(main(page), words) : row(page, W.open.rows(0)[2]!).getByText(words, { exact: true }), `${what}, ${open ? 'open' : 'closed'}`).toBeVisible();
      if (told.includes(words)) for (const theirs of [W.W9.outside, W.W9.gone(NAME.sizwe)]) await expect(text(main(page), theirs), `${what}: said once`).toHaveCount(0);
      if (!open) { await expect(row(page, W.open.rows(0)[2]!).getByRole('link', { name: W.open.rows(0)[2]!, exact: true })).toHaveAttribute('href', AT.private); await expect(openAll(page)).toBeDisabled(); }
    }
    await s.change({ users: hrList(), put: { core_people: FOLK, help_desk: RIGHT } });
    await page.reload();
    await (open ? expect(text(main(page), W.W13.open)).toBeVisible() : count(page, 5));
    for (const words of [W.W7.elsewhere, W.W9.outside, W.W9.gone(NAME.sizwe), ...told]) await expect(text(main(page), words), 'all well').toHaveCount(0);
  }
});

test('NH-470 AC-19 Close to staff asks first; cancel keeps it open; closed again it can be opened again', async ({ page, w, s }) => {
  await openPage(w, s, 'open', [...RIGHT, ...answer, ...question, ...saved('TOPICS', await stdTopics()), ...saved('OPEN', { open: true }, { by: 'sub-hr2-a', older: [{ value: { open: false } }] })]);
  await expect(text(main(page), W.W13.by(NAME.hr2, BEFORE_DAY))).toBeVisible();
  await expect(list(page)).toHaveCount(0);
  await press(page, button(main(page), W.W13.close), W.W13.close);
  const d = page.getByRole('dialog', { name: W.W13.ask, exact: true }).or(page.getByRole('alertdialog', { name: W.W13.ask, exact: true }));
  await expect(text(d, W.W13.what)).toBeVisible();
  await button(d, 'Cancel').click(); await expect(d).toHaveCount(0);
  expect(s.changes()).toEqual([]);
  await button(main(page), W.W13.close).click(); await button(d, W.W13.close).click();
  await count(page, 5);
  expect(s.changes().map((c) => [c.path, c.body, c.status])).toEqual([['/settings/open', { expected_version: 2, open: false }, 200]]);
  await openAll(page).click(); await expect(text(main(page), W.W13.by(SAVER, now()))).toBeVisible();
  s.next('POST', /open/, 500);
  await button(main(page), W.W13.close).click(); await button(d, W.W13.close).click();
  await says(page.locator('main, [role="dialog"], [role="alertdialog"]'), W.failed, 'it could not be closed');
  expect((await s.stored('OPEN')).value.open).toBe(true);
});

test('NH-470 AC-19 Refused by the server: the row that is not done shows; someone else opened it; a call that fails; a page that cannot be read', async ({ page, w, s }) => {
  await openPage(w, s, 'open', [...RIGHT, ...answer, ...question, ...saved('TOPICS', await stdTopics())]);
  await count(page, 5);
  s.next('POST', /open/, async () => { await s.change({ put: { help_desk: saved('PRIVATE', TWO) } }); });
  await openAll(page).click();
  await count(page, 4);
  await expect(row(page, W.open.rows(0)[2]!).getByText(W.W7.elsewhere, { exact: true })).toBeVisible(); await expect(openAll(page)).toBeDisabled();
  await s.change({ put: { help_desk: RIGHT } }); await page.reload(); await count(page, 5);
  s.next('POST', /open/, 500);
  await openAll(page).click(); await says(main(page), W.failed, 'it could not be opened'); expect(await s.stored('OPEN')).toBeUndefined();
  s.next('POST', /open/, async () => { await s.change({ put: { help_desk: saved('OPEN', { open: true }, { by: 'sub-hr2-a' }) } }); });
  await openAll(page).click();
  await says(main(page), W.changed, 'somebody else opened it'); await expect(text(main(page), W.W13.by(NAME.hr2, BEFORE_DAY)), 'the latest').toBeVisible();
  s.next('GET', /settings/, 500, 99); await page.reload();
  await expect(heading(page)).toHaveText(W.open.title); await expect(text(main(page), W.wrong)).toBeVisible();
  await expect(main(page).getByRole('button', { name: new RegExp(`^(${W.open.all}|${W.W13.close})$`) }).and(page.locator(':enabled')), 'nothing to press').toHaveCount(0);
  s.mend(); await button(main(page), W.again).click(); await expect(text(main(page), W.W13.open)).toBeVisible();
});
let topics: any = null;
/** The standard topics as the code answers them. */
async function stdTopics(): Promise<any> {
  topics ??= oneOf(play([getOne('topics', WHO.admin)])[0]!, 'topics').value;
  return JSON.parse(JSON.stringify(topics));
}

// ================================================================ AC-20
/** Moves with the Tab key until this is where the keyboard is. */
async function tabTo(page: Page, l: Locator, what: string, back = false): Promise<void> {
  const here = () => l.evaluate((e) => e === document.activeElement).catch(() => false);
  for (let i = 0; i < 90 && !(await here()); i++) await page.keyboard.press(back ? 'Shift+Tab' : 'Tab');
  expect(await here(), `the keyboard reaches ${what}`).toBe(true);
}
const focusIn = (page: Page): Promise<boolean> => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"], [role="alertdialog"]'));
async function search(page: Page, field: Locator, name: string): Promise<void> {
  await tabTo(page, field, name);
  await page.keyboard.type(name.split(' ')[0]!.slice(0, 5));
  await expect(page.getByRole('option').filter({ hasText: name })).toBeVisible();
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  await expect(field).toHaveValue(new RegExp(name));
}

test('NH-470 AC-20 By keyboard alone: a reply time, a stand-in, the two people and opening; the focus goes into a drawer or dialog and back', async ({ page, w, s }) => {
  test.skip(!wide(page), 'A keyboard is used at the desktop width.');
  await openPage(w, s, 'times', [...answer, ...question, ...saved('TOPICS', await stdTopics())]); await drawn(page);
  await tabTo(page, sw(main(page), W.times.remind), 'the reminder'); await page.keyboard.press('Space');
  await tabTo(page, saveButton(page), W.save); await page.keyboard.press('Enter');
  await expect(saveButton(page)).toBeDisabled(); expect((await s.stored('TIMES')).value.remind_day_before).toBe(false);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await tabTo(page, button(main(page), W.standard), W.standard); await page.keyboard.press('Enter');
  await expect(dialog(page)).toBeVisible(); await expect.poll(() => focusIn(page), { message: 'the focus goes into the dialog' }).toBe(true);
  await page.keyboard.press('Escape'); await expect(dialog(page)).toHaveCount(0);
  await expect(button(main(page), W.standard), 'and back').toBeFocused();
  await tabTo(page, button(main(page), W.older), W.older, true); await page.keyboard.press('Enter');
  await expect(dialog(page)).toBeVisible(); await expect.poll(() => focusIn(page)).toBe(true); await page.keyboard.press('Escape'); await expect(button(main(page), W.older)).toBeFocused();
  const add = button(main(page), W.W4.add);
  await tabTo(page, add, W.W4.add); await page.keyboard.press('Enter');
  const d = dialog(page, W.W4.add); await expect(d).toBeVisible(); await expect.poll(() => focusIn(page)).toBe(true);
  await search(page, who(d, W.W4.away), NAME.hr); await search(page, who(d, W.W4.by), NAME.sizwe);
  await tabTo(page, box(d, W.W4.from), W.W4.from); await page.keyboard.type(wordsOf(day(1))); await tabTo(page, box(d, W.W4.to), W.W4.to); await page.keyboard.type(wordsOf(day(3)));
  await tabTo(page, button(d, 'Save'), 'Save'); await page.keyboard.press('Enter'); await expect(d).toHaveCount(0);
  await expect(line(page, NAME.sizwe, NAME.hr)).toBeVisible(); await expect(add, 'the focus is back').toBeFocused();

  await page.goto(AT.private); await settled(page);
  await search(page, who(main(page), W.private.first), NAME.hr); await tabTo(page, phone(page, 0), 'the phone'); await page.keyboard.type('082 555 0134');
  await search(page, who(main(page), W.private.second), NAME.sizwe); await tabTo(page, phone(page, 1), 'the phone'); await page.keyboard.type('082 555 0178');
  await tabTo(page, saveButton(page), W.save); await page.keyboard.press('Enter');
  await expect(confirmButton(page)).toBeEnabled(); await tabTo(page, confirmButton(page), W.W7.confirm, true); await page.keyboard.press('Enter');
  await expect(text(main(page), W.W7.by(SAVER, now()))).toBeVisible();

  await page.goto(AT.open); await count(page, 5);
  await tabTo(page, openAll(page), W.open.all); await page.keyboard.press('Enter'); await expect(text(main(page), W.W13.open)).toBeVisible();
  await tabTo(page, button(main(page), W.W13.close), W.W13.close); await page.keyboard.press('Enter');
  await expect.poll(() => focusIn(page)).toBe(true); await page.keyboard.press('Escape');
  await expect(button(main(page), W.W13.close)).toBeFocused(); expect((await s.stored('OPEN')).value.open).toBe(true);
});

test('NH-470 AC-20 Every page, drawer and dialog fits its width with the longest names, and nothing is covered', async ({ page, w, s }) => {
  const long = 'Nomvulazamandlovu-Hlengiwe Mthembu-Breytenbach'.split(' ') as [string, string];
  const folk = FOLK.map((p) => (/PERSON#(sizwe|zanele)-a$/.test(p.pk) ? { ...p, first_name: long[0], last_name: `${long[1]}${/sizwe/.test(p.pk) ? '' : '-Smith'}`, work_email: `${long.join('.').toLowerCase()}@a-very-long-company-name.nh458.example` } : p));
  const people = [{ ...kept(NAME.sizwe), name: long.join(' '), email: `${long.join('.').toLowerCase()}@a-very-long-company-name.nh458.example` }, { ...kept(NAME.zanele), name: `${long.join(' ')}-Smith` }];
  await openPage(w, s, 'times', [...standIns(entry(NAME.zanele, NAME.sizwe, -1, 5)), ...saved('PRIVATE', { people, outside_route: true }), ...saved('TIMES', STD.times, { by: 'sub-sizwe-a' })], { folk }); await drawn(page);
  const fits = async (what: string) => {
    expect(await sideways(page), `${what}: no scrolling sideways`).toBeLessThanOrEqual(0);
    // A drawer slides in, so this waits for it to stand still.
    await expect.poll(() => page.evaluate(() => { const box = document.querySelector('[role="dialog"]') ?? document.querySelector('main')!; const cut: string[] = [];
      for (const e of box.querySelectorAll<HTMLElement>('button, a, input, select, textarea, li, p, h1, h2, h3, label')) { const r = e.getBoundingClientRect(); if (r.width > 1 && r.height > 1 && getComputedStyle(e).visibility !== 'hidden' && !e.closest('.pp-visually-hidden') && (r.right > innerWidth + 1 || r.left < -1)) cut.push(`${e.tagName} ${(e.textContent ?? '').trim().slice(0, 40)}`); } return cut; }), { message: `${what}: nothing off the edge` }).toEqual([]);
  };
  await fits('reply times');
  for (const l of [within(page), tick(main(page), 'Sunday'), sw(main(page), W.emails.all.ask_back), box(main(page), W.W2.after), keep(page), saveButton(page), button(main(page), W.standard), button(main(page), W.older), button(main(page), W.W4.add)]) await reach(page, l, 'a control');
  await line(page, long.join(' '), `${long.join(' ')}-Smith`).getByRole('button').or(line(page, long.join(' '), `${long.join(' ')}-Smith`).getByRole('link')).first().click();
  await fits('a stand-in'); for (const n of ['Remove', 'Cancel', 'Save']) await expect(button(dialog(page), n)).toBeVisible(); await button(dialog(page), 'Cancel').click();
  await button(main(page), W.standard).click(); await fits('back to standard'); await expect(button(dialog(page), 'Cancel')).toBeInViewport(); await button(dialog(page), 'Cancel').click();
  await page.goto(AT.private); await settled(page); await fits('private matters');
  for (const l of [who(main(page), W.private.first), phone(page, 1), sw(main(page), W.W8), confirmButton(page), saveButton(page)]) await reach(page, l, 'a control');
  await page.goto(AT.open); await expect(list(page)).toBeVisible(); await fits('open');
  for (const l of await list(page).getByRole('link').all()) await reach(page, l, 'a row');
  await s.change({ put: { help_desk: saved('OPEN', { open: true }, { by: 'sub-sizwe-a' }) } }); await page.reload();
  await reach(page, button(main(page), W.W13.close), W.W13.close); await fits('open to staff');
});
