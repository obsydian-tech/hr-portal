import type { Locator, Page } from '@playwright/test';
import { expect } from './support/fixtures';
import { inSight, sideways } from './support/nh-380-page/team';
import { watchErrors } from './support/rec-ui/harness';
import {
  A, COMPANY, FOLK, G1, G2, LIST, NEW_DAY, OLD_DAY, SAVER, W, cell, chosen, dialog, field, found, heading, main, nameOf, openTopic, openTopics, optionsOf, pickPerson, plain, ready, row, rows, save, saved, says, saysAt,
  searchBox, someone, stored, switchOf, table, test, theySave, topics, whoAnswers, type Desk, type Server,
} from './support/nh-469/page';

/**
 * NH-469 (HD-12) · Topics, one topic and Groups: the pages (AC-12, AC-13, AC-13b, AC-14).
 * The server's own criteria are in nh-469.spec.ts. Spec: onboarding-cards/specs/NH-469.md. Choices where it is silent: cards/nh-469.md.
 *
 * The pages here talk to the real help desk function of this tree on a stand-in AWS (support/nh-469/page.ts), signed in as the Administrator.
 * Every test runs at both widths, so AC-14's "at 390 every action can be done" is every test below at 390.
 */
const wide = (page: Page): boolean => page.viewportSize()!.width >= 1000;
const person = (id: string) => ({ kind: 'person', id, since: '2027-01-02T00:00:00.000Z' });
const team = (id: string) => ({ kind: 'group', id, since: '2027-01-02T00:00:00.000Z' });
const member = (id: string) => ({ person_id: id, since: '2027-01-02T00:00:00.000Z' });
const PAY_TEAM = { id: G1, name: 'Pay team', members: [member('sizwe-a')] };
const STAFF = { id: G2, name: 'Site office', members: [member('hr2-a')] };
/** Topics saved once: Lerato answers Pay, the Pay team answers Benefits, Equipment is hidden and Contract has its own reply time of one day. */
const usual = () => topics((_t, by) => {
  by('pay').answerers = [person('lerato-a')];
  by('benefits').answerers = [team(G1)];
  by('equipment').shown = false;
  by('contract').reply_days = 1;
  by('contract').extra_questions = [{ id: 'x-aaaaaaaaaa1', label: 'Which site do you work at?', kind: 'text', required: false }];
});
const desk = (value: { topics: any[] } = usual(), groups: any[] = [PAY_TEAM, STAFF], more: Desk = []): Desk => [...saved(A, 'TOPICS', value), ...saved(A, 'GROUPS', { groups }), ...more];
const NAMES = usual().topics.map((t) => t.name as string);
const byId = (v: any, id: string): any => v.topics.find((t: any) => t.id === id);
/** The one save of this kind the page made: what it sent. */
function sent(s: Server, type = 'topics'): any {
  expect(s.puts(type), `one save of ${type}`).toHaveLength(1);
  return s.puts(type)[0]!.body;
}
const dayWords = (n: number) => (n === 1 ? '1 working day' : `${n} working days`);
const line = (page: Page, words: string): Locator => main(page).getByText(words, { exact: true });
const button = (l: Locator, name: string): Locator => l.getByRole('button', { name, exact: true });

let errors: string[] = [];
test.beforeEach(({ page }) => { errors = watchErrors(page); });
test.afterEach(({ s }) => {
  if (test.info().status !== 'passed') return;
  expect(errors, 'no error in the browser').toEqual([]);
  expect(s?.strange ?? [], 'only the calls of the settings and the people search').toEqual([]);
});

// ---------------------------------------------------------------- AC-12: the Topics page
test('NH-469 AC-12 Topics lists every topic with who answers, extra questions, reply time and its switch, with Something private last', async ({ page, w, s }) => {
  await openTopics(w, s, desk());
  await ready(page);
  const want = NAMES.map((n) => [n, W.everyone, W.none, dayWords(2), 'On']);
  const at = (id: string) => want[NAMES.indexOf(nameOf(usual(), id))]!;
  at('pay')[1] = 'Lerato Mokoena';
  at('benefits')[1] = 'Pay team';
  at('equipment')[4] = 'Off';
  at('letters')[2] = '2';
  at('contract')[2] = '1';
  at('contract')[3] = '1 working day';
  await expect.poll(() => table(page), { message: 'the rows' }).toEqual([...want, [W.private, W.nobody, W.none, W.notSent, 'On']]);
  const heads = await main(page).locator('table thead th').evaluateAll((ths) => ths.map((t) => (t.textContent ?? '').trim()));
  expect(heads, 'the columns').toEqual([...W.columns]);
  await expect(line(page, W.line(11)), 'ten shown topics and Something private').toBeVisible();
  if (wide(page)) await expect(main(page).getByRole('navigation', { name: /breadcrumb/i }).getByText(W.crumb, { exact: true }), 'the breadcrumb (the part leaves it out on a phone)').toBeVisible();
  await expect(page, 'the tab title').toHaveTitle(`${W.title} · ${COMPANY}`);
  // Something private: nothing to open, move or switch.
  const last = rows(page).last();
  await expect(last.getByRole('link')).toHaveCount(0);
  await expect(last.getByRole('button')).toHaveCount(0);
  await expect(last.getByRole('switch')).toBeDisabled();
});

test('NH-469 AC-12 The version line says who saved it and when, and "See older versions" lists every version', async ({ page, w, s }) => {
  const older = Array.from({ length: 60 }, (_x, i) => ({ value: usual(), by: i === 58 ? 'sub-nobody-knows' : 'sub-admin-a' }));
  await openTopics(w, s, [...saved(A, 'TOPICS', usual(), { older }), ...saved(A, 'GROUPS', { groups: [PAY_TEAM, STAFF] })]);
  await ready(page);
  await expect(main(page).getByText('Version 61', { exact: true })).toBeVisible();
  await expect(main(page).getByText('Live', { exact: true })).toBeVisible();
  await expect(line(page, `Saved by ${SAVER}, ${OLD_DAY}`)).toBeVisible();
  await button(main(page), W.older).click();
  const d = dialog(page);
  await expect(d).toBeVisible();
  // More than one page of versions, so the drawer reads on: by itself or with a button. A button may go away while it is looked at.
  const readOn = async () => { const more = d.getByRole('button').filter({ hasNotText: /^(Close|Cancel)?$/ }).last(); if (await more.count()) await more.click({ timeout: 1000 }).catch(() => undefined); };
  const until = (l: Locator, what: string) =>
    expect.poll(async () => { if (await l.count()) return true; await readOn(); return (await l.count()) > 0; }, { message: what, timeout: 20_000, intervals: [300] }).toBe(true);
  const seen = (n: number) => until(d.getByText(new RegExp(`Version ${n}(?!\\d)`)).first(), `version ${n} is listed`);
  await seen(61); await seen(1);
  await expect(d.getByText(new RegExp(`Saved by ${SAVER}, ${OLD_DAY}`)).first()).toBeAttached();
  const texts = await d.locator('li, tr').allInnerTexts();
  const of = (n: number) => texts.filter((t) => new RegExp(`Version ${n}(?!\\d)`).test(t));
  for (let n = 1; n <= 61; n++) expect(of(n), `version ${n}, once`).toHaveLength(1);
  expect(of(59)[0], 'a saver with no name: no "Saved by" part').not.toMatch(/Saved by|sub-|null|undefined/);
  await expect(d.getByRole('button', { name: /restore|put|use|back to/i }), 'it cannot put one back').toHaveCount(0);
  expect(s.calls.filter((c) => c.method !== 'GET'), 'looking saves nothing').toEqual([]);
  // The second page of versions fails: said in words, never a shorter list that looks whole.
  await page.reload();
  await ready(page);
  let pages = 0;
  s.next('GET', /versions$/, async () => { pages += 1; s.next('GET', /versions$/, 500, 99); });
  await button(main(page), W.older).click();
  await expect(d).toBeVisible();
  await until(d.getByText(W.wrong).first(), 'the failed page is said');
  expect(pages, 'the first page was read').toBe(1);
  s.mend();
  await button(d, W.again).click();
  await seen(1);
});

test('NH-469 AC-12 Never saved: no version line. Saved by someone with no name: no "Saved by" part. Two named people on Something private', async ({ page, w, s }) => {
  await openTopics(w, s, [...saved(A, 'PRIVATE', { people: ['lerato-a', 'hr2-a'], outside_route: true }), ...saved(A, 'TIMES', { reply_days: 4, working_days: ['MON', 'TUE', 'WED', 'THU', 'FRI'], remind_day_before: true })]);
  await ready(page);
  await expect(main(page).getByText(/^Version \d/)).toHaveCount(0);
  await expect(button(main(page), W.older)).toHaveCount(0);
  await expect(main(page).getByText(/Saved by/)).toHaveCount(0);
  const t = await table(page);
  expect(t.at(-1), 'two people set').toEqual([W.private, W.two, W.none, W.notSent, 'On']);
  expect(new Set(t.slice(0, -1).map((r) => r[3])), "the company's own reply time").toEqual(new Set([dayWords(4)]));
  await s.change({ help_desk: saved(A, 'TOPICS', usual(), { by: 'sub-nobody-knows' }) });
  await page.reload();
  await ready(page);
  await expect(main(page).getByText('Version 1', { exact: true })).toBeVisible();
  await expect(main(page).getByText(/Saved by|sub-|null|undefined/)).toHaveCount(0);
  await expect((await openTopic(page, NAMES[0]!)).getByText(/Last changed by\s*(,|$)|sub-|null|undefined/), 'nor an odd word for the name in the drawer').toHaveCount(0);
});

test('NH-469 AC-12 A switch saves at once with only that topic changed, and the page reads the topics again', async ({ page, w, s }) => {
  await openTopics(w, s, desk());
  await ready(page);
  const pay = nameOf(usual(), 'pay');
  const reads = s.reads();
  await switchOf(page, pay).click();
  await expect.poll(() => cell(page, pay, 4)).toBe('Off');
  await expect(main(page).getByText('Version 2', { exact: true }), 'read again').toBeVisible();
  await expect(line(page, `Saved by ${SAVER}, ${NEW_DAY}`)).toBeVisible();
  await expect(line(page, W.line(10))).toBeVisible();
  expect(s.reads(), 'a fresh read after the save').toBeGreaterThan(reads);
  expect(sent(s).expected_version).toBe(1);
  const want = usual(); byId(want, 'pay').shown = false;
  expect(plain(sent(s).value), 'the whole setting as read, with one topic changed').toEqual(plain(want));
  expect(await cell(page, pay, 1), 'the names are still there').toBe('Lerato Mokoena');
  // And on again, from the new version.
  await switchOf(page, pay).click();
  await expect(main(page).getByText('Version 3', { exact: true })).toBeVisible();
  expect(s.puts()[1]!.body.expected_version).toBe(2);
  expect(byId(await stored(s), 'pay').shown).toBe(true);
});

test('NH-469 AC-12 The last shown topic cannot be switched off', async ({ page, w, s }) => {
  await openTopics(w, s, desk(topics((t) => { t.forEach((x) => { x.shown = x.id === 'pay' || x.id === 'leave'; }); })));
  await ready(page);
  const [pay, leave] = [nameOf(usual(), 'pay'), nameOf(usual(), 'leave')];
  await expect(switchOf(page, pay)).toBeEnabled();
  await switchOf(page, leave).click();
  // Every switch may be off while a save is under way, so look once it is done.
  await expect(main(page).getByText('Version 2', { exact: true })).toBeVisible();
  await expect(switchOf(page, leave)).toBeEnabled();
  expect(await switchOf(page, pay).isDisabled(), 'now the only one shown').toBe(true);
  await expect(line(page, W.line(2))).toBeVisible();
});

test('NH-469 AC-12 "Move" opens a small dialog, asks for a place and no reason, and saves the new order', async ({ page, w, s }) => {
  await openTopics(w, s, desk());
  await ready(page);
  const name = nameOf(usual(), 'policies');
  await button(main(page), `Move ${name}`).click();
  const d = dialog(page, `Move ${name}`);
  const to = d.getByRole('combobox', { name: 'Move to', exact: true });
  expect(await optionsOf(to), 'a place for each topic, Something private not counted').toEqual(NAMES.map((_n, i) => String(i + 1)));
  await expect(d.getByRole('textbox'), 'no reason asked').toHaveCount(0);
  await to.selectOption({ label: '2' });
  await button(d, 'Cancel').click();
  await expect(dialog(page)).toHaveCount(0);
  expect(s.puts(), 'Cancel sends nothing').toEqual([]);
  await button(main(page), `Move ${name}`).click();
  await to.selectOption({ label: '2' });
  await button(d, 'Move').click();
  const order = [NAMES[0]!, name, ...NAMES.filter((n, i) => i > 0 && n !== name)];
  await expect(main(page).getByText('Version 2', { exact: true })).toBeVisible();
  expect((await table(page)).map((r) => r[0]), 'the new order').toEqual([...order, W.private]);
  const want = usual();
  expect(plain(sent(s).value).topics, 'every topic whole, in the new order').toEqual(order.map((n) => plain(want).topics.find((t: any) => t.name === n)));
  // Down, to the last place.
  await button(main(page), `Move ${NAMES[0]}`).click();
  await dialog(page).getByRole('combobox', { name: 'Move to', exact: true }).selectOption({ label: String(NAMES.length) });
  await button(dialog(page), 'Move').click();
  await expect(main(page).getByText('Version 3', { exact: true })).toBeVisible();
  expect((await table(page)).map((r) => r[0])).toEqual([...order.slice(1), NAMES[0], W.private]);
});

test('NH-469 AC-12 A topic can be dragged by its handle to a new place', async ({ page, w, s }) => {
  test.skip(!wide(page), 'a phone moves topics with the "Move" dialog (6.1)');
  await openTopics(w, s, desk());
  await ready(page);
  const grip = (await button(main(page), `Move ${NAMES[0]}`).boundingBox())!;
  const third = (await rows(page).nth(2).boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + 4, grip.y + grip.height / 2 + 12, { steps: 4 });
  await page.mouse.move(grip.x + grip.width / 2, third.y + third.height - 4, { steps: 12 });
  await page.mouse.up();
  await expect(main(page).getByText('Version 2', { exact: true })).toBeVisible();
  const order = [NAMES[1], NAMES[2], NAMES[0], ...NAMES.slice(3)];
  expect((await table(page)).map((r) => r[0])).toEqual([...order, W.private]);
  expect(sent(s).value.topics.map((t: any) => t.name)).toEqual(order);
  await expect(dialog(page), 'a drag opens no dialog').toHaveCount(0);
});

test('NH-469 AC-12 A read that fails shows "Something went wrong" and "Try again", and never a half-true list', async ({ page, w, s }) => {
  s.next('GET', /./, 500, 99);
  await openTopics(w, s, desk());
  await says(main(page), W.wrong, 'the words');
  await expect(heading(page), 'the heading stays').toHaveText(W.title);
  await expect(rows(page), 'no list').toHaveCount(0);
  s.mend();
  s.next('GET', /./, 'offline', 99);
  await button(main(page), W.again).click();
  await says(main(page), W.wrong, 'still');
  s.mend();
  await button(main(page), W.again).click();
  await ready(page);
  await expect(main(page).getByText(W.wrong)).toHaveCount(0);
  expect(await cell(page, nameOf(usual(), 'pay'), 1)).toBe('Lerato Mokoena');
  // One read of several fails: where the page reads the settings one by one, each of them counts.
  for (const type of new Set(s.calls.filter((c) => c.method === 'GET' && c.type && c.status === 200).map((c) => c.type!))) {
    s.next('GET', new RegExp(`^/settings/${type}$`), 500, 99);
    await page.reload();
    await says(main(page), W.wrong, `the read of ${type} failed`);
    await expect(rows(page), `the read of ${type} failed: no half-true list`).toHaveCount(0);
    s.mend();
  }
});

test('NH-469 AC-12 A save that fails says so, and the switch or the order goes back to what is saved', async ({ page, w, s }) => {
  await openTopics(w, s, desk());
  await ready(page);
  const before = await table(page);
  for (const how of [500, 'offline'] as const) {
    s.next('PUT', /topics/, how);
    await switchOf(page, NAMES[0]!).click();
    await says(main(page), W.failed, `a switch, ${how}`);
    await expect.poll(() => table(page), { message: `a switch, ${how}: back to what is saved` }).toEqual(before);
    s.next('PUT', /topics/, how);
    await button(main(page), `Move ${NAMES[0]}`).click();
    await dialog(page).getByRole('combobox', { name: 'Move to', exact: true }).selectOption({ label: '3' });
    await button(dialog(page), 'Move').click();
    await expect(dialog(page)).toHaveCount(0);
    await expect.poll(() => s.puts().length % 2, { message: 'the move was sent' }).toBe(0);
    await says(main(page), W.failed, `a move, ${how}`);
    await expect.poll(() => table(page), { message: `a move, ${how}: back to what is saved` }).toEqual(before);
  }
  expect(byId(await stored(s), 'leave').shown, 'nothing was saved').toBe(true);
  await switchOf(page, NAMES[0]!).click();
  await expect(main(page).getByText('Version 2', { exact: true })).toBeVisible();
  await expect(main(page).getByText(W.failed), 'the message goes once a save works').toHaveCount(0);
});

test('NH-469 AC-12 Someone else saved first: the page shows the latest, says so, and writes nothing over it', async ({ page, w, s }) => {
  await openTopics(w, s, desk());
  await ready(page);
  await theySave(s, 'topics', (v) => { byId(v, 'pay').name = 'Pay, payslips and tax'; });
  await switchOf(page, NAMES[0]!).click();
  await says(main(page), W.changed, 'the words');
  await expect(main(page).getByRole('link', { name: 'Pay, payslips and tax', exact: true }), 'the latest').toBeVisible();
  await expect(main(page).getByText('Version 2', { exact: true })).toBeVisible();
  await expect(switchOf(page, NAMES[0]!), 'the switch shows what is saved').toBeChecked();
  expect(s.puts().map((c) => c.status), 'one try, refused, not sent again').toEqual([409]);
  expect(byId(await stored(s), 'pay').name).toBe('Pay, payslips and tax');
  // The same for a move.
  await theySave(s, 'topics', (v) => { byId(v, 'pay').name = 'Pay and tax'; });
  await button(main(page), `Move ${NAMES[0]}`).click();
  await dialog(page).getByRole('combobox', { name: 'Move to', exact: true }).selectOption({ label: '3' });
  await button(dialog(page), 'Move').click();
  await expect(main(page).getByRole('link', { name: 'Pay and tax', exact: true }), 'a move: the latest').toBeVisible();
  await says(main(page), W.changed, 'a move: the words');
  expect((await table(page))[0]![0], 'a move: the order that is saved').toBe(NAMES[0]);
  expect(s.puts().map((c) => c.status), 'a move: one try, refused, not sent again').toEqual([409, 409]);
});

test('NH-469 AC-12 "Add a topic" is off at 30 topics, counting hidden ones and Something private', async ({ page, w, s }) => {
  const many = (n: number) => topics((t) => { while (t.length < n) t.push({ id: `t-${String(t.length).padStart(10, '0')}`, name: `Topic number ${t.length}`, shown: t.length % 2 === 0, reply_days: null, answerers: [], extra_questions: [] }); });
  await openTopics(w, s, desk(many(28)));
  await ready(page);
  await expect(button(main(page), W.add), '28 stored').toBeEnabled();
  await theySave(s, 'topics', (v) => { v.topics.push({ name: 'The last one', shown: false, reply_days: null, answerers: [], extra_questions: [] }); });
  await page.reload();
  await ready(page);
  await expect(button(main(page), W.add), '29 stored').toBeDisabled();
});

test('NH-469 AC-12 An answerer whose group or record is gone shows as "Everyone in HR", and saving something else keeps them', async ({ page, w, s }) => {
  const value = topics((_t, by) => { by('pay').answerers = [person('ghost-a')]; by('benefits').answerers = [team('g-goneaaaa01')]; by('hours').answerers = [person('gone-a')]; });
  await openTopics(w, s, desk(value));
  await ready(page);
  const who = async (id: string) => await cell(page, nameOf(value, id), 1);
  expect(await who('pay'), 'no record').toBe(W.everyone);
  expect(await who('benefits'), 'a group that is gone').toBe(W.everyone);
  expect(await who('hours'), 'someone who left still shows by name').toBe('Pieter Botha');
  await switchOf(page, nameOf(value, 'other')).click();
  await expect(main(page).getByText('Version 2', { exact: true })).toBeVisible();
  // N-1 of the check report: the same in the drawer, where saving something else keeps the stored answerer too.
  for (const id of ['pay', 'benefits'] as const) {
    const d = await openTopic(page, nameOf(value, id));
    expect(await chosen(whoAnswers(d)), `the drawer of ${id} shows the same`).toBe(W.everyone);
    await field(d, W.within).fill('5');
    await save(d);
    await expect(dialog(page)).toHaveCount(0);
    await expect.poll(async () => byId(await stored(s), id).reply_days).toBe(5);
  }
  const left = await openTopic(page, nameOf(value, 'hours'));
  expect(await chosen(whoAnswers(left)), 'someone who left, in the drawer').toBe('Pieter Botha, Clerk');
  await button(left, 'Cancel').click();
  await expect(dialog(page)).toHaveCount(0);
  const now = await stored(s);
  for (const id of ['pay', 'benefits', 'hours']) expect(byId(now, id).answerers, `${id} keeps its answerer, "since" and all`).toEqual(byId(value, id).answerers);
  // Picked on purpose, "Everyone in HR" does take them off.
  const d = await openTopic(page, nameOf(value, 'pay'));
  await whoAnswers(d).selectOption({ label: W.aPerson });
  await whoAnswers(d).selectOption({ label: W.everyone });
  await save(d);
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(async () => byId(await stored(s), 'pay').answerers).toEqual([]);
});

// ---------------------------------------------------------------- AC-13: one topic
test('NH-469 AC-13 One topic opens in a drawer over the list, by its link and by its address', async ({ page, w, s }) => {
  await openTopics(w, s, desk());
  await ready(page);
  const contract = nameOf(usual(), 'contract');
  const d = await openTopic(page, contract);
  await expect(page).toHaveURL(`${LIST}/contract`);
  await expect(heading(page), 'the list stays under it').toHaveText(W.title);
  await expect(rows(page)).toHaveCount(NAMES.length + 1);
  await says(d, W.seen, 'the line under the title');
  await expect(field(d, W.name)).toHaveValue(contract);
  expect(await chosen(whoAnswers(d))).toBe(W.everyone);
  await expect(field(d, W.within)).toHaveValue('1');
  await expect(d.getByText('working days', { exact: true })).toBeVisible();
  await expect(d.getByText(W.extra, { exact: true })).toBeVisible();
  await expect(d.getByText(W.upTo, { exact: true })).toBeVisible();
  await expect(d.getByText(`Last changed by ${SAVER}, ${OLD_DAY}`, { exact: true })).toBeVisible();
  await button(d, 'Cancel').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page).toHaveURL(LIST);
  await page.goto(`${LIST}/pay`);
  const pay = dialog(page, nameOf(usual(), 'pay'));
  await expect(pay, 'opened by its address').toBeVisible();
  expect(await chosen(whoAnswers(pay)), 'the person named now, with their job').toBe('Lerato Mokoena, HR officer');
  expect(await optionsOf(whoAnswers(pay)), 'everyone, each group, the person named now, and a person').toEqual(expect.arrayContaining([W.everyone, 'Pay team', 'Site office', 'Lerato Mokoena, HR officer', W.aPerson]));
  for (const id of ['private', 'no-such-topic']) {
    await page.goto(`${LIST}/${id}`);
    await ready(page);
    await expect(heading(page)).toHaveText(W.title);
    await page.waitForTimeout(300);
    await expect(dialog(page), `${id}: the list only`).toHaveCount(0);
  }
  expect(s.puts()).toEqual([]);
});

test('NH-469 AC-13 A new topic: its name must be filled and at most 60 long, and it is saved after the others', async ({ page, w, s }) => {
  await openTopics(w, s, desk());
  await ready(page);
  await button(main(page), W.add).click();
  const d = dialog(page, W.add);
  await expect(field(d, W.name)).toHaveValue('');
  await expect(field(d, W.within), "the company's own reply time").toHaveValue('2');
  await save(d);
  await saysAt(d, field(d, W.name), W.required, 'no name');
  await field(d, W.name).fill('   ');
  await save(d);
  await saysAt(d, field(d, W.name), W.required, 'only spaces');
  await field(d, W.name).fill('T'.repeat(61));
  await save(d);
  await saysAt(d, field(d, W.name), W.tooLong, '61 letters');
  expect(s.puts(), 'none of these is saved').toEqual([]);
  const name = 'T'.repeat(60);
  await field(d, W.name).fill(name);
  await save(d);
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(async () => (await table(page)).at(-2)).toEqual([name, W.everyone, W.none, dayWords(2), 'On']);
  await expect(line(page, W.line(12))).toBeVisible();
  const { value, expected_version } = sent(s);
  expect(expected_version).toBe(1);
  expect(plain(value).topics.slice(0, -1), 'the others as they were').toEqual(plain(usual()).topics);
  expect(value.topics.at(-1)).toEqual({ name, shown: true, reply_days: null, answerers: [], extra_questions: [] });
});

test('NH-469 AC-13 Rename a topic; a name another topic has is refused at the field, and nothing typed is lost', async ({ page, w, s }) => {
  await openTopics(w, s, desk());
  await ready(page);
  // Both ways round: the topic above holds the name, and the topic below holds it.
  for (const [id, taken] of [['contract', 'pay'], ['leave', 'policies']] as const) {
    const d = await openTopic(page, nameOf(usual(), id));
    await field(d, W.within).fill('7');
    await field(d, W.name).fill(nameOf(usual(), taken).toUpperCase());
    await save(d);
    await saysAt(d, field(d, W.name), W.W3.topic, `${id} named like ${taken}`);
    await expect(field(d, W.within), 'what was typed is still there').toHaveValue('7');
    await button(d, 'Cancel').click();
    await expect(dialog(page)).toHaveCount(0);
  }
  const before = s.puts().length;
  const d = await openTopic(page, nameOf(usual(), 'pay'));
  await field(d, W.name).fill('Pay and tax');
  await save(d);
  await expect(dialog(page)).toHaveCount(0);
  await expect(main(page).getByRole('link', { name: 'Pay and tax', exact: true })).toBeVisible();
  await expect.poll(() => cell(page, 'Pay and tax', 1), { message: 'the names are read again' }).toBe('Lerato Mokoena');
  const want = usual(); byId(want, 'pay').name = 'Pay and tax';
  expect(plain(s.puts()[before]!.body.value)).toEqual(plain(want));
  expect(byId(await stored(s), 'pay').answerers, 'the answerer keeps their "since"').toEqual(byId(want, 'pay').answerers);
});

test('NH-469 AC-13 Reply within: untouched stays "none of its own", a number is saved, emptied goes back, and only 1 to 30 is taken', async ({ page, w, s }) => {
  await openTopics(w, s, desk());
  await ready(page);
  const days = async (id: string) => byId(await stored(s), id).reply_days;
  const go = async (id: string, change: (d: Locator) => Promise<void>) => {
    const d = await openTopic(page, nameOf(usual(), id));
    await change(d);
    await save(d);
    await expect(dialog(page)).toHaveCount(0);
  };
  await go('pay', async (d) => { await expect(field(d, W.within)).toHaveValue('2'); await field(d, W.name).fill('Pay'); });
  expect(await days('pay'), 'untouched: still none of its own').toBeNull();
  await go('leave', async (d) => { await field(d, W.within).fill('30'); });
  expect(await days('leave')).toBe(30);
  await expect.poll(() => cell(page, NAMES[0]!, 3)).toBe(dayWords(30));
  await go('contract', async (d) => { await field(d, W.within).fill(''); });
  expect(await days('contract'), 'emptied: none of its own').toBeNull();
  const n = (await stored(s)).topics.length;
  for (const typed of ['0', '31', '2.5']) {
    const d = await openTopic(page, nameOf(usual(), 'hours'));
    await field(d, W.within).fill(typed);
    await save(d);
    await page.waitForTimeout(500);
    await expect(d, `"${typed}": the drawer stays open`).toBeVisible();
    expect(await days('hours'), `"${typed}" is not saved`).toBeNull();
    await button(d, 'Cancel').click();
    await expect(dialog(page)).toHaveCount(0);
  }
  expect((await stored(s)).topics).toHaveLength(n);
});

test('NH-469 AC-13 Who answers: a group, a person found by search, someone with no sign-in shown but not choosable, and everyone', async ({ page, w, s }) => {
  await openTopics(w, s, desk());
  await ready(page);
  const answerers = async (id: string) => byId(await stored(s), id).answerers;
  let d = await openTopic(page, nameOf(usual(), 'leave'));
  await expect(searchBox(d), 'no search until "A person" is chosen').toHaveCount(0);
  await whoAnswers(d).selectOption({ label: 'Site office' });
  await save(d);
  await expect(dialog(page)).toHaveCount(0);
  expect(plain(await answerers('leave'))).toEqual([{ kind: 'group', id: G2 }]);
  await expect.poll(() => cell(page, NAMES[0]!, 1)).toBe('Site office');

  d = await openTopic(page, nameOf(usual(), 'hours'));
  await whoAnswers(d).selectOption({ label: W.aPerson });
  await save(d);
  await page.waitForTimeout(400);
  await expect(d, 'nobody chosen yet: it does not save').toBeVisible();
  expect(s.puts(), 'and sends nothing').toHaveLength(1);
  const box = searchBox(d);
  await box.fill('z');
  await page.waitForTimeout(800); // longer than any pause before a search goes out
  await box.fill('');
  await box.pressSequentially('zulu');
  const sine = found(page, 'Sinenhlanhla Zulu');
  await expect(sine, 'no sign-in: shown').toBeVisible();
  await expect(sine).toContainText(W.W2);
  await expect(sine, 'and cannot be chosen').toHaveAttribute('aria-disabled', 'true');
  await sine.click({ force: true });
  await save(d);
  await page.waitForTimeout(400);
  expect(s.puts(), 'choosing them does nothing').toHaveLength(1);
  await box.fill('');
  await box.pressSequentially('botha');
  await page.waitForTimeout(900);
  await expect(found(page, 'Botha'), 'someone who left is not offered').toHaveCount(0);
  await box.fill('');
  await box.pressSequentially('siz');
  await expect(found(page, 'Sizwe Khoza'), 'with their job, to tell two people apart').toContainText('Payroll clerk');
  await expect(found(page, 'Sizwe Khoza')).not.toContainText(W.W2);
  await found(page, 'Sizwe Khoza').click();
  await save(d);
  await expect(dialog(page)).toHaveCount(0);
  expect(plain(await answerers('hours'))).toEqual([{ kind: 'person', id: 'sizwe-a' }]);
  await expect.poll(() => cell(page, nameOf(usual(), 'hours'), 1)).toBe('Sizwe Khoza');
  expect(s.calls.filter((c) => c.path === '/people' && c.status >= 400), 'one letter is never sent to the search').toEqual([]);

  d = await openTopic(page, nameOf(usual(), 'pay'));
  await whoAnswers(d).selectOption({ label: W.everyone });
  await save(d);
  await expect(dialog(page)).toHaveCount(0);
  expect(await answerers('pay')).toEqual([]);
});

test('NH-469 AC-13 Someone who changed between the search and "Save" is refused in words, and nothing typed is lost', async ({ page, w, s }) => {
  await openTopics(w, s, desk());
  await ready(page);
  const change = (more: Record<string, unknown>) => s.change({ core_people: [someone(A, 'sizwe-a', { first_name: 'Sizwe', last_name: 'Khoza', job_title: 'Payroll clerk', ...more })] });
  const d = await openTopic(page, nameOf(usual(), 'hours'));
  await field(d, W.name).fill('Hours');
  await whoAnswers(d).selectOption({ label: W.aPerson });
  await pickPerson(page, searchBox(d), 'siz', 'Sizwe Khoza');
  await change({ status: 'LEFT' });
  await save(d);
  await says(d, W.failed, 'they left: the general words');
  await expect(field(d, W.name)).toHaveValue('Hours');
  await change({ sub: '' });
  await save(d);
  await saysAt(d, searchBox(d), W.W2, 'they have no sign-in: at the field');
  await expect(d.getByText(W.failed), 'and not the general words as well').toHaveCount(0);
  await change({});
  await save(d);
  await expect(dialog(page)).toHaveCount(0);
  expect(plain(byId(await stored(s), 'hours'))).toMatchObject({ name: 'Hours', answerers: [{ kind: 'person', id: 'sizwe-a' }] });
});

test("NH-469 AC-13 Extra questions: one of each kind, must answer or not, the company's own can be removed, eight at most", async ({ page, w, s }) => {
  await openTopics(w, s, desk());
  await ready(page);
  const q = (d: Locator) => ({
    label: d.getByRole('textbox', { name: /^Question\b/ }), kind: d.getByRole('combobox', { name: /^Answer\b/ }), must: d.getByRole('combobox', { name: /^Must answer\b/ }),
    remove: d.getByRole('button', { name: /^Remove\b/ }), choices: d.getByRole('textbox', { name: new RegExp(`^${W.W4.choices}\\b`) }),
  });
  let d = await openTopic(page, nameOf(usual(), 'leave'));
  await expect(q(d).label, 'none yet').toHaveCount(0);
  const KINDS = [['Words', 'text'], ['Date', 'date'], ['Yes or no', 'yes_no'], [W.W4.long, 'long_text'], [W.W4.number, 'number'], [W.W4.choice, 'choice']] as const;
  for (const [i, [word]] of KINDS.entries()) {
    await button(d, W.addQuestion).click();
    await q(d).label.nth(i).fill(`Extra ${i + 1}?`);
    if (i === 0) expect((await optionsOf(q(d).kind.first())).sort(), 'the six kinds').toEqual(KINDS.map((k) => k[0]).sort());
    await q(d).kind.nth(i).selectOption({ label: word });
    expect(await optionsOf(q(d).must.nth(i))).toEqual(['Yes', 'No']);
    await q(d).must.nth(i).selectOption({ label: i % 2 ? 'No' : 'Yes' });
  }
  await expect(q(d).choices, 'only "A choice" has choices').toHaveCount(1);
  await q(d).choices.fill('Day shift\nNight shift\n\n');
  await button(d, W.addQuestion).click();
  await button(d, W.addQuestion).click();
  await expect(q(d).label).toHaveCount(8);
  await expect(button(d, W.addQuestion), 'eight at most').toBeDisabled();
  await q(d).remove.last().click();
  await q(d).remove.last().click();
  await expect(button(d, W.addQuestion)).toBeEnabled();
  await save(d);
  await expect(dialog(page)).toHaveCount(0);
  const kept = byId(await stored(s), 'leave').extra_questions as any[];
  expect(kept.map(({ id: _id, ...rest }) => rest)).toEqual(KINDS.map(([, kind], i) => ({ label: `Extra ${i + 1}?`, kind, required: i % 2 === 0, ...(kind === 'choice' ? { choices: ['Day shift', 'Night shift'] } : {}) })));
  await expect.poll(() => cell(page, NAMES[0]!, 2)).toBe('6');

  d = await openTopic(page, nameOf(usual(), 'leave'));
  await expect(q(d).label.nth(5)).toHaveValue('Extra 6?');
  await expect(q(d).choices, 'the choices come back').toHaveValue(/^Day shift\nNight shift\s*$/);
  await q(d).remove.nth(1).click();
  await expect(q(d).label.nth(1), 'the second one went').toHaveValue('Extra 3?');
  await save(d);
  await expect(dialog(page)).toHaveCount(0);
  expect(byId(await stored(s), 'leave').extra_questions, 'the others keep their ids').toEqual(kept.filter((_x, i) => i !== 1));

  // A question with no words is not saved, and not quietly left out either. Which words show is not pinned.
  d = await openTopic(page, nameOf(usual(), 'hours'));
  await button(d, W.addQuestion).click();
  await save(d);
  await page.waitForTimeout(500);
  await expect(q(d).label, 'the drawer stays open with the question in it').toHaveCount(1);
  expect(byId(await stored(s), 'hours').extra_questions).toEqual([]);
  await button(d, 'Cancel').click();
  await expect(dialog(page)).toHaveCount(0);

  d = await openTopic(page, nameOf(usual(), 'letters'));
  await expect(q(d).label, 'the two standard questions').toHaveCount(2);
  await expect(q(d).remove, 'cannot be removed').toHaveCount(0);
  await button(d, W.addQuestion).click();
  await expect(q(d).remove, "the company's own can").toHaveCount(1);
});

test('NH-469 AC-13 A failed save keeps what was typed; a save after someone else reads the newest into the drawer; Cancel sends nothing', async ({ page, w, s }) => {
  await openTopics(w, s, desk());
  await ready(page);
  const pay = nameOf(usual(), 'pay');
  let d = await openTopic(page, pay);
  await field(d, W.name).fill('Money');
  await field(d, W.within).fill('9');
  await button(d, 'Cancel').click();
  await expect(dialog(page)).toHaveCount(0);
  expect(s.puts(), 'Cancel sends nothing').toEqual([]);
  d = await openTopic(page, pay);
  await expect(field(d, W.name), 'and keeps nothing').toHaveValue(pay);
  await field(d, W.name).fill('Money');
  for (const how of [500, 'offline'] as const) {
    s.next('PUT', /topics/, how);
    await save(d);
    await says(d, W.failed, `${how}`);
    await expect(field(d, W.name)).toHaveValue('Money');
    await expect(button(d, 'Save'), 'and it can be saved again').toBeEnabled();
  }
  await theySave(s, 'topics', (v) => { byId(v, 'pay').name = 'Pay, by someone else'; byId(v, 'pay').reply_days = 6; byId(v, 'leave').shown = false; });
  await save(d);
  d = dialog(page);
  await says(d, W.changed, 'someone else saved first');
  await expect(field(d, W.name), 'the newest copy').toHaveValue('Pay, by someone else');
  await expect(field(d, W.within)).toHaveValue('6');
  expect(byId(await stored(s), 'pay').name, 'nothing written over it').toBe('Pay, by someone else');
  await field(d, W.name).fill('Money at last');
  await save(d);
  await expect(dialog(page)).toHaveCount(0);
  const now = await stored(s);
  expect(byId(now, 'pay')).toMatchObject({ name: 'Money at last', reply_days: 6 });
  expect(byId(now, 'leave').shown, "the other person's change stays").toBe(false);
  // The same for a new topic.
  await button(main(page), W.add).click();
  d = dialog(page, W.add);
  await field(d, W.name).fill('Uniforms');
  await theySave(s, 'topics', (v) => { byId(v, 'hours').name = 'Hours, by someone else'; });
  await save(d);
  await says(dialog(page), W.changed, 'a new topic: someone else saved first');
  await field(dialog(page), W.name).fill('Uniforms');
  await save(dialog(page));
  await expect(dialog(page)).toHaveCount(0);
  const after = await stored(s);
  expect(after.topics.at(-1).name).toBe('Uniforms');
  expect(byId(after, 'hours').name, "their change stays under the new topic").toBe('Hours, by someone else');
});

// ---------------------------------------------------------------- AC-13b: groups
const openGroups = async (page: Page): Promise<Locator> => {
  await button(main(page), W.W1.groups).click();
  const d = dialog(page, W.W1.groups);
  await expect(d).toBeVisible();
  return d;
};
const groupOf = async (d: Locator, name: string): Promise<Locator> => {
  const all = d.getByRole('group');
  for (let i = 0; i < await all.count(); i++) if ((await field(all.nth(i), 'Name').count()) && (await field(all.nth(i), 'Name').inputValue()) === name) return all.nth(i);
  throw new Error(`no group "${name}" in the drawer`);
};
const addTo = (g: Locator): Locator => g.getByRole('combobox', { name: new RegExp(`^(${W.W1.person}|${W.search})`) });
/** Takes a person off, or removes the group: the button that says so with their name. */
const removeIn = (g: Locator, name: string): Locator => g.getByRole('button', { name: new RegExp(`^Remove.*${name}`) });

test('NH-469 AC-13b Groups: make one, rename one, add and take out people, and the new group can then answer a topic', async ({ page, w, s }) => {
  await openTopics(w, s, desk());
  await ready(page);
  let d = await openGroups(page);
  const pay = await groupOf(d, 'Pay team');
  await expect(pay.getByText(W.W1.people, { exact: true })).toBeVisible();
  await expect(pay.getByText('Sizwe Khoza')).toBeVisible();
  await expect((await groupOf(d, 'Site office')).getByText('Nomsa Dube')).toBeVisible();
  await field(pay, 'Name').fill('Pay and tax');
  await pickPerson(page, addTo(pay), 'lera', 'Lerato Mokoena');
  await expect(removeIn(pay, 'Lerato Mokoena')).toBeVisible();
  await removeIn(pay, 'Sizwe Khoza').click();
  await expect(removeIn(pay, 'Sizwe Khoza')).toHaveCount(0);
  await button(d, W.W1.add).click();
  const fresh = await groupOf(d, '');
  await field(fresh, 'Name').fill('Night office');
  await pickPerson(page, addTo(fresh), 'siz', 'Sizwe Khoza');
  await expect(removeIn(fresh, 'Sizwe Khoza')).toBeVisible();
  await removeIn(await groupOf(d, 'Site office'), 'Site office').click();
  expect(s.puts('groups'), 'nothing is saved before "Save"').toEqual([]);
  await save(d);
  await expect(dialog(page)).toHaveCount(0);
  expect(sent(s, 'groups').expected_version).toBe(1);
  const now = (await stored(s, 'GROUPS')).groups as any[];
  expect(plain(now).map((g: any) => ({ ...g, id: g.id === G1 ? G1 : 'new' }))).toEqual([{ id: G1, name: 'Pay and tax', members: [{ person_id: 'lerato-a' }] }, { id: 'new', name: 'Night office', members: [{ person_id: 'sizwe-a' }] }]);
  await expect.poll(() => cell(page, nameOf(usual(), 'benefits'), 1), { message: 'the list is read again' }).toBe('Pay and tax');
  d = await openTopic(page, nameOf(usual(), 'leave'));
  await whoAnswers(d).selectOption({ label: 'Night office' });
  await save(d);
  await expect(dialog(page)).toHaveCount(0);
  expect(plain(byId(await stored(s), 'leave').answerers)).toEqual([{ kind: 'group', id: now[1].id }]);
  // Saving the groups again untouched keeps every "since".
  d = await openGroups(page);
  await field(await groupOf(d, 'Night office'), 'Name').fill('Night shift office');
  await save(d);
  await expect(dialog(page)).toHaveCount(0);
  expect((await stored(s, 'GROUPS')).groups).toEqual([now[0], { ...now[1], name: 'Night shift office' }]);
});

test('NH-469 AC-13b Groups: a missing, long or taken name, a group a topic uses, and a person who cannot be chosen are each said in words', async ({ page, w, s }) => {
  await openTopics(w, s, desk());
  await ready(page);
  let d = await openGroups(page);
  let g = await groupOf(d, 'Site office');
  const name = field(g, 'Name');
  await name.fill('');
  await save(d);
  await saysAt(d, name, W.required, 'no name');
  await name.fill('S'.repeat(61));
  await save(d);
  await saysAt(d, name, W.tooLong, '61 letters');
  await name.fill('PAY  team');
  await save(d);
  await saysAt(d, name, W.W3.group, 'a taken name');
  await expect(name, 'what was typed is still there').toHaveValue('PAY  team');
  await name.fill('Site office');
  // W-2: shown, not choosable.
  await addTo(g).fill('');
  await addTo(g).pressSequentially('zulu');
  await expect(found(page, 'Sinenhlanhla Zulu')).toContainText(W.W2);
  await expect(found(page, 'Sinenhlanhla Zulu')).toHaveAttribute('aria-disabled', 'true');
  // N-2 of the check report: someone who changed between the search and "Save".
  const change = (more: Record<string, unknown>) => s.change({ core_people: [someone(A, 'lerato-a', { first_name: 'Lerato', last_name: 'Mokoena', ...more })] });
  await pickPerson(page, addTo(g), 'lera', 'Lerato Mokoena');
  await expect(removeIn(g, 'Lerato Mokoena')).toBeVisible();
  await change({ sub: '' });
  await save(d);
  await saysAt(d, addTo(g), W.W2, 'no sign-in');
  await change({ status: 'LEFT' });
  await save(d);
  await says(d, W.failed, 'they left: the general words');
  await expect(removeIn(g, 'Lerato Mokoena'), 'nothing typed is lost').toBeVisible();
  // A group needs somebody in it (3.2); there are no words of its own for that.
  await removeIn(g, 'Lerato Mokoena').click();
  await removeIn(g, 'Nomsa Dube').click();
  await save(d);
  await says(d, W.failed, 'nobody in it: the general words');
  expect((await stored(s, 'GROUPS')).groups, 'nothing was saved').toEqual([PAY_TEAM, STAFF]);
  await button(d, 'Cancel').click();
  await expect(dialog(page)).toHaveCount(0);
  // W-5: Benefits uses the Pay team.
  d = await openGroups(page);
  g = await groupOf(d, 'Pay team');
  await removeIn(g, 'Pay team').click();
  await save(d);
  await says(d, W.W5, 'a topic uses it');
  await expect(d.getByText(W.failed), 'and not the general words as well').toHaveCount(0);
  expect((await stored(s, 'GROUPS')).groups).toEqual([PAY_TEAM, STAFF]);
  await button(d, 'Cancel').click();
  await expect(dialog(page)).toHaveCount(0);
  d = await openGroups(page);
  await groupOf(d, 'Pay team');
  expect(s.puts('groups').every((c) => c.status === 400), 'every save was refused, Cancel sent none').toBe(true);
});

test('NH-469 AC-13b Groups: a failed save keeps what was typed, and someone else saving first shows the latest', async ({ page, w, s }) => {
  await openTopics(w, s, desk());
  await ready(page);
  const d = await openGroups(page);
  await field(await groupOf(d, 'Pay team'), 'Name').fill('Pay people');
  for (const how of [500, 'offline'] as const) {
    s.next('PUT', /groups/, how);
    await save(d);
    await says(d, W.failed, `${how}`);
    await groupOf(d, 'Pay people');
  }
  await theySave(s, 'groups', (v) => { v.groups[1].name = 'Head office'; });
  await save(d);
  await says(d, W.changed, 'someone else saved first');
  await expect.poll(async () => { try { await groupOf(d, 'Head office'); return true; } catch { return false; } }, { message: 'the newest copy' }).toBe(true);
  expect(((await stored(s, 'GROUPS')).groups as any[]).map((g) => g.name), 'nothing written over it').toEqual(['Pay team', 'Head office']);
  await field(await groupOf(d, 'Pay team'), 'Name').fill('Pay people');
  await save(d);
  await expect(dialog(page)).toHaveCount(0);
  expect(((await stored(s, 'GROUPS')).groups as any[]).map((g) => g.name)).toEqual(['Pay people', 'Head office']);
});

test('NH-469 AC-13b Groups: someone who left, or whose record is gone, stays in the group when something else is saved', async ({ page, w, s }) => {
  const old = { ...PAY_TEAM, members: [member('sizwe-a'), member('gone-a'), member('ghost-a')] };
  await openTopics(w, s, desk(usual(), [old, STAFF]));
  await ready(page);
  const d = await openGroups(page);
  await field(await groupOf(d, 'Pay team'), 'Name').fill('Pay and tax');
  await save(d);
  await expect(dialog(page)).toHaveCount(0);
  expect((await stored(s, 'GROUPS')).groups).toEqual([{ ...old, name: 'Pay and tax' }, STAFF]);
});

test('NH-469 AC-13b Fifteen groups at most', async ({ page, w, s }) => {
  const some = Array.from({ length: 14 }, (_x, i) => ({ id: `g-${String(i).padStart(10, '0')}`, name: `Group ${i}`, members: [] }));
  await openTopics(w, s, desk(topics(), some));
  await ready(page);
  const d = await openGroups(page);
  await button(d, W.W1.add).click();
  await expect(button(d, W.W1.add)).toBeDisabled();
});

// ---------------------------------------------------------------- AC-14: phone, keyboard, focus
test('NH-469 AC-14 Nothing scrolls sideways or is cut off, also with long names, and every control can be reached', async ({ page, w, s }) => {
  const long = 'Overtime, public holidays, Sunday work and shift allowances xx'.slice(0, 60);
  const value = topics((_t, by) => { by('pay').name = long; by('pay').answerers = [person('long-a')]; by('leave').answerers = [team(G1)]; });
  const folk = [...FOLK, someone(A, 'long-a', { first_name: 'Nomathembakhanyisile Precious', last_name: 'van der Westhuizen-Mokoena', job_title: 'Assistant regional distribution coordinator' })];
  await openTopics(w, s, desk(value, [{ ...PAY_TEAM, name: 'G'.repeat(60), members: [member('long-a')] }, STAFF]), LIST, folk);
  await ready(page);
  const fits = async (what: string) => expect(await sideways(page), `${what}: no sideways scroll`).toBeLessThanOrEqual(0);
  await fits('the list');
  for (const l of [button(main(page), W.add), button(main(page), W.W1.groups), button(main(page), W.older), button(main(page), `Move ${long}`), main(page).getByRole('link', { name: long, exact: true })]) await inSight(page, l, String(l));
  await inSight(page, row(page, long).locator('td').nth(1), 'who answers');
  const inside = async (d: Locator, what: string) => {
    await fits(what);
    const width = page.viewportSize()!.width;
    for (const c of await d.locator('input:visible, select:visible, textarea:visible, button:visible').all()) {
      await c.scrollIntoViewIfNeeded();
      const b = (await c.boundingBox())!;
      expect(b.x, `${what}: ${await c.getAttribute('aria-label')} not off the left`).toBeGreaterThanOrEqual(-1);
      expect(b.x + b.width, `${what}: ${await c.getAttribute('aria-label')} not off the right`).toBeLessThanOrEqual(width + 1);
    }
  };
  let d = await openTopic(page, long);
  await whoAnswers(d).selectOption({ label: W.aPerson });
  await button(d, W.addQuestion).click();
  await inside(d, 'one topic');
  await button(d, 'Cancel').click();
  await expect(dialog(page)).toHaveCount(0);
  d = await openGroups(page);
  await inside(d, 'groups');
  await button(d, 'Cancel').click();
  await expect(dialog(page)).toHaveCount(0);
  await button(main(page), `Move ${long}`).click();
  await inside(dialog(page), 'move');
  await button(dialog(page), 'Cancel').click();
  await expect(dialog(page)).toHaveCount(0);
  await button(main(page), W.older).click();
  await inside(dialog(page), 'older versions');
});

const focusIn = (l: Locator): Promise<boolean> => l.evaluate((e) => e.contains(document.activeElement));
/** Presses Tab until this control has the focus. */
async function tabTo(page: Page, l: Locator, what: string): Promise<void> {
  for (let i = 0; i < 80; i++) {
    if (await l.evaluate((e) => e === document.activeElement).catch(() => false)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab does not reach ${what}`);
}
/** Picks an option of the focused list with the keyboard. */
async function pickByKey(page: Page, l: Locator, label: string): Promise<void> {
  const all = await optionsOf(l);
  for (let i = 0; i < all.length && (await chosen(l)) !== label; i++) await page.keyboard.press('ArrowDown');
  for (let i = 0; i < all.length && (await chosen(l)) !== label; i++) await page.keyboard.press('ArrowUp');
  expect(await chosen(l)).toBe(label);
}

test('NH-469 AC-14 With the keyboard alone: switch, move, change a topic, name a person and make a group; focus goes in and comes back', async ({ page, w, s }) => {
  test.skip(!wide(page), 'a phone has no Tab key; its own checks are every test above at 390');
  await openTopics(w, s, desk());
  await ready(page);
  await main(page).getByRole('link', { name: NAMES[0]!, exact: true }).focus();
  // The switch.
  await tabTo(page, switchOf(page, NAMES[0]!), 'the switch');
  await page.keyboard.press('Space');
  await expect(main(page).getByText('Version 2', { exact: true })).toBeVisible();
  // Move.
  const move = button(main(page), `Move ${NAMES[1]}`);
  await tabTo(page, move, 'the move handle');
  await page.keyboard.press('Enter');
  let d = dialog(page, `Move ${NAMES[1]}`);
  await expect.poll(() => focusIn(d), { message: 'focus goes into the dialog' }).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(move, 'and back to the handle').toBeFocused();
  await page.keyboard.press('Enter');
  const to = d.getByRole('combobox', { name: 'Move to', exact: true });
  await tabTo(page, to, '"Move to"');
  await pickByKey(page, to, '1');
  await tabTo(page, button(d, 'Move'), '"Move"');
  await page.keyboard.press('Enter');
  await expect(main(page).getByText('Version 3', { exact: true })).toBeVisible();
  // One topic: a person named by typing, arrow and Enter.
  const link = main(page).getByRole('link', { name: nameOf(usual(), 'hours'), exact: true });
  await tabTo(page, link, 'the topic link');
  await page.keyboard.press('Enter');
  d = dialog(page, nameOf(usual(), 'hours'));
  await expect.poll(() => focusIn(d), { message: 'focus goes into the drawer' }).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(link, 'and back to the topic that was opened').toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => focusIn(d)).toBe(true);
  await tabTo(page, whoAnswers(d), 'who answers');
  await pickByKey(page, whoAnswers(d), W.aPerson);
  await tabTo(page, searchBox(d), 'the search');
  await page.keyboard.type('siz');
  await expect(found(page, 'Sizwe Khoza')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(found(page, 'Sizwe Khoza')).toHaveCount(0);
  await tabTo(page, button(d, 'Save'), '"Save"');
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toHaveCount(0);
  expect(plain(byId(await stored(s), 'hours').answerers)).toEqual([{ kind: 'person', id: 'sizwe-a' }]);
  // Add a topic: focus back to the button.
  const add = button(main(page), W.add);
  await add.focus();
  await page.keyboard.press('Enter');
  d = dialog(page, W.add);
  await expect.poll(() => focusIn(d)).toBe(true);
  await tabTo(page, button(d, 'Cancel'), '"Cancel"');
  await page.keyboard.press('Enter');
  await expect(add).toBeFocused();
  // Groups.
  const groups = button(main(page), W.W1.groups);
  await groups.focus();
  await page.keyboard.press('Enter');
  d = dialog(page, W.W1.groups);
  await expect.poll(() => focusIn(d)).toBe(true);
  await tabTo(page, button(d, W.W1.add), 'the button for a new group');
  await page.keyboard.press('Enter');
  const g = await groupOf(d, '');
  await tabTo(page, field(g, 'Name'), 'its name');
  await page.keyboard.type('Night office');
  await tabTo(page, addTo(g), 'its search');
  await page.keyboard.type('lera');
  await expect(found(page, 'Lerato Mokoena')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(removeIn(g, 'Lerato Mokoena')).toBeVisible();
  await tabTo(page, button(d, 'Save'), '"Save"');
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toHaveCount(0);
  await expect(groups, 'and back to "Groups"').toBeFocused();
  expect(((await stored(s, 'GROUPS')).groups as any[]).map((x) => x.name)).toEqual(['Pay team', 'Site office', 'Night office']);
});
