import type { Page } from '@playwright/test';
import { ON_DEV, expect } from './support/fixtures';
import { AT, FOLK, P, W, card, choice, fits, go, h1, inOrder, main, message, named, press, readable, reopen, squeeze, stuckOn, tab, table, tappable, test, textOf, tick, twin, words, type Server } from './support/nh-472/page';
import { A, KAGISO, LAST_DAY, LEAVE, LETTERS, NOMSA, THABO, WHO, ZINHLE, active, answered, assign, bodyOf, by, head, hrList, job, leaving, nameOf, open, priv, q, timer, type Q, type Row } from './support/nh-472/world';

/**
 * NH-472 (HD-15, red) step A · what HR and Administrators see when somebody leaves: Questions, Private matters and Open to staff, at 1280 and at 390
 * (AC-25). The server's own criteria are in nh-472.spec.ts. Spec: onboarding-cards/specs/NH-472.md, sections 4 to 6 and 12. Choices where it is silent:
 * cards/nh-472.md (T-472.n). The pages talk to the real help desk function of this tree on a stand-in AWS. It is Monday 11 January 2027, 09:14.
 */
test.beforeEach(() => { test.skip(ON_DEV, 'Runs before merge, with the stand-in.'); });
const Z = [named(ZINHLE, { status: 'LEFT' }), job(ZINHLE, '2024-03-01', LAST_DAY)];
const hers = (id: string, m: Q = {}): Row[] => q(id, { handed: ZINHLE, ...m });
const mark = (name: string, left_on: string | null, person_id = name) => ({ more: { came_back: { person_id, name, left_on } } });
const NONE = /came back to the list/;

// ================================================================================================ Questions
test.describe('NH-472 step A · Questions', () => {
  test('AC-25 Two questions come back after a night: the warning as drawn, above the list, and "Nobody yet" in each row; it follows as each gets somebody', async ({ w, s }) => {
    const { page } = w;
    await go(w, s, 'questions', [...answered({ leave: [by.name(NOMSA)] }), ...hers('q1', { words: 'My payslip is short' }), ...hers('q2', { topic: LETTERS, words: 'Letter for my bank' }), ...hers('q3', { topic: LEAVE, words: 'Leave next year' })], { people: Z, night: [leaving()] });
    const box = await message(page, W.back.heading, W.back.line);
    await expect(main(page).getByRole('table')).toBeVisible();
    expect((await box.boundingBox())!.y, 'as drawn: above the tabs').toBeLessThan((await tab(page, 'Closed').boundingBox())!.y);
    await expect(main(page).locator('.pp-lozenge').filter({ hasText: W.nobody }), 'as drawn: a label in each of the two rows').toHaveCount(2);
    const rows = await table(page);
    expect(rows.map((r) => [r[0], r[3]]).sort()).toEqual([['Leave next year', 'Nomsa Dube'], ['Letter for my bank', W.nobody], ['My payslip is short', W.nobody]]);
    await fits(page, main(page), 'Questions');
    await tappable(page, 'Questions');
    await readable(page, 'main', 'Questions');
    await s.they(assign(WHO.hr2, { version: (await s.head('q2')).version, person_id: null }, {}, 'q2'));
    await reopen(page, 'questions');
    await message(page, W.W1.heading, W.W1.line('Zinhle Mthembu', '8 January 2027'));
    await s.they(assign(WHO.hr2, { version: (await s.head('q1')).version, person_id: NOMSA }, {}, 'q1'));
    await reopen(page, 'questions');
    await expect(main(page).getByRole('table')).toBeVisible();
    await expect(words(main(page), NONE), 'the last one has somebody').toHaveCount(0);
  });

  test('AC-25 One warning for each leaver, the newest first; no last day known; the words for one and for more; a filter changes nothing', async ({ w, s }) => {
    const { page } = w;
    const long = 'Nokuthula Makhosazana Khumalo-van der Westhuizen';
    await go(w, s, 'questions', [
      ...answered({}), ...q('a1', mark('Zinhle Mthembu', '2026-12-31')), ...q('a2', { topic: LEAVE, ...mark('Zinhle Mthembu', '2026-12-31') }), ...q('b1', mark(long, '2027-01-10')), ...q('c1', mark('Kagiso Molefe', null)), ...q('d1', mark('Thabo Mahlangu', null)), ...q('d2', mark('Thabo Mahlangu', null)),
    ]);
    await message(page, W.W1.heading, W.W1.line(long, '10 January 2027'));
    await message(page, W.back.heading, W.back.line.replace('8 January 2027', '31 December 2026'));
    await message(page, W.W1.heading, W.W1.one('Kagiso Molefe'));
    await message(page, W.back.heading, W.W1.many('Thabo Mahlangu'));
    await inOrder(main(page), [long, 'Zinhle Mthembu was'], 'the newest leaver first');
    await fits(page, main(page), 'Questions with four warnings');
    await choice(main(page), 'Topic').selectOption({ label: LEAVE.name });
    await expect.poll(async () => (await table(page)).length).toBe(1);
    await message(page, W.back.heading, W.back.line.replace('8 January 2027', '31 December 2026'), 'the count is of all of them');
  });

  test('AC-25 Nothing came back: no warning; while it loads and when it fails there is none either; "Try again" brings it', async ({ w, s }) => {
    const { page } = w;
    const hold = { reached: Promise.resolve(), go: () => undefined as void };
    await go(w, s, 'questions', [...answered({}), ...hers('q1')], { people: Z, night: [leaving()], before: () => Object.assign(hold, s.hold('GET', /^\/hr\/questions$/)) });
    await hold.reached;
    await expect(words(main(page), NONE), 'loading').toHaveCount(0);
    hold.go();
    await message(page, W.W1.heading, W.W1.line('Zinhle Mthembu', '8 January 2027'));
    s.next('GET', /^\/hr\/questions$/, 500);
    await tab(page, 'Closed').click();
    await expect(words(main(page), W.wrong).first()).toBeVisible();
    await press(main(page), W.again).click();
    await message(page, W.W1.heading, W.W1.line('Zinhle Mthembu', '8 January 2027'), 'on the other tab too');
    await s.they(assign(WHO.hr2, { version: (await s.head('q1')).version, person_id: null }));
    await reopen(page, 'questions');
    await expect(main(page).getByRole('table')).toBeVisible();
    await expect(words(main(page), NONE)).toHaveCount(0);
  });
});

// ================================================================================================ Private matters and Open to staff: the notices
const KNOWN = [twin('hr-a', true), twin(KAGISO, false)];
const until = (end?: string) => job(KAGISO, '2024-03-01', end);
type Case = { what: string; desk?: Row[]; people?: Row[]; users?: ReturnType<typeof hrList>; heading: string; line: string; theirs?: RegExp | string };
const K = 'Kagiso Molefe';
const CASES: Case[] = [
  { what: 'leaves, as drawn', people: [until('2027-01-31')], heading: W.leaves.heading, line: W.leaves.line },
  { what: 'leaves, CCMA off', desk: priv(KNOWN, { route: false }), people: [until('2027-01-31')], heading: W.leaves.heading, line: W.W3('second', false) },
  { what: 'the first person leaves', desk: priv([...KNOWN].reverse()), people: [until('2027-01-31')], heading: W.leaves.heading, line: W.W3('first') },
  { what: 'the first person leaves, CCMA off', desk: priv([...KNOWN].reverse(), { route: false }), people: [until('2027-01-31')], heading: W.leaves.heading, line: W.W3('first', false) },
  { what: 'left', people: [named(KAGISO, { status: 'LEFT' }), until(LAST_DAY)], heading: W.W2.heading(K, '8 January 2027'), line: W.W2.line('second'), theirs: W.theirs.gone },
  { what: 'left, no day known, first person, CCMA off', desk: priv([...KNOWN].reverse(), { route: false }), people: [named(KAGISO, { status: 'WITHDRAWN' })], heading: W.W2.none(K), line: W.W2.line('first', false), theirs: W.theirs.gone },
  { what: 'joined HR', desk: priv(KNOWN, { confirmed: false }), users: hrList({ [KAGISO]: 'in' }), heading: W.W4.heading(K), line: W.W4.line, theirs: W.theirs.outside },
  { what: 'cannot sign in', people: [named(KAGISO, { user_sub: undefined })], heading: W.W5.heading(K), line: W.W5.line, theirs: W.theirs.gone },
];
test.describe('NH-472 step A · the notices for Administrators', () => {
  for (const which of ['private', 'open'] as const) {
    for (const c of CASES) {
      test(`AC-25 ${which === 'private' ? 'Private matters' : 'Open to staff'}: ${c.what}`, async ({ w, s }) => {
        const { page } = w;
        await go(w, s, which, [...answered({}), ...(c.desk ?? priv(KNOWN))], { people: c.people, users: c.users });
        const box = await message(page, c.heading, c.line);
        const below = which === 'private' ? words(main(page), 'Two people').first() : words(main(page), 'The help desk is open to staff').first();
        await expect(below).toBeVisible();
        expect((await box.boundingBox())!.y, 'on top').toBeLessThan((await below.boundingBox())!.y);
        if (c.theirs && which === 'open') await expect(words(main(page), c.theirs), 'the other line that says the same is left out').toHaveCount(0);
        await fits(page, box, c.what);
      });
    }
  }
  test('AC-25 Both people at once, also before the help desk is open; it can be read in light and dark', async ({ w, s }) => {
    const { page } = w;
    await go(w, s, 'open', [...open(A, false), ...answered({}), ...priv(KNOWN)], { people: [until('2027-01-31'), ...FOLK.filter((r) => r['person_id'] === 'hr-a').map((r) => ({ ...r, user_sub: undefined }))] });
    await message(page, W.leaves.heading, W.leaves.line);
    await message(page, W.W5.heading('Nandi Buthelezi'), W.W5.line);
    await inOrder(main(page), ['Nandi Buthelezi', K, 'Before you open it'], 'the first person first, above the list');
    await tappable(page, 'Open to staff');
    await readable(page, 'main', 'Open to staff');
  });
  test('AC-25 Nothing to say, or it was taken back: no notice; a failed load shows none; once another person is saved it is gone', async ({ w, s }) => {
    const { page } = w;
    await go(w, s, 'private', [...answered({}), ...priv(KNOWN)], { people: [until('2027-01-31')], before: () => s.next('GET', /^\/settings\/private$/, 500) });
    await expect(words(main(page), W.wrong).first()).toBeVisible();
    await expect(words(main(page), /leaves on/)).toHaveCount(0);
    await press(main(page), W.again).click();
    await message(page, W.leaves.heading, W.leaves.line);
    const field = main(page).getByRole('combobox', { name: 'Second person', exact: true });
    await field.fill('');
    await field.pressSequentially('Thabo');
    await page.getByRole('option').filter({ hasText: 'Thabo Mahlangu' }).click();
    await press(main(page), W.W6.save).click();
    await expect(words(main(page), W.leaves.heading), 'somebody else is named').toHaveCount(0);
    await expect.poll(async () => active((await s.ask({} as never)) as never, 'PRIVATE').value.people.map((p: any) => p.person_id)).toEqual(['hr-a', THABO]);
    await s.rowsAre([until(undefined)]);
  });
  test('AC-25 After the nightly refresh the page still says who confirmed the two people, and when', async ({ w, s }) => {
    const { page } = w;
    await go(w, s, 'private', [...answered({}), ...priv(KNOWN)], { people: [named(KAGISO, { job_title: 'Head cook' })], night: [timer()] });
    const row = active((await s.ask({} as never)) as never, 'PRIVATE');
    expect([row.version, row.saved_by ?? null, row.confirmed], 'the refresh wrote a new version').toEqual([3, null, true]);
    await expect(words(main(page), W.theirs.by('Hennie Steyn', '5 Jan 2027'))).toBeVisible();
    await expect(main(page)).not.toContainText(/null|undefined|Invalid/);
  });
});

// ================================================================================================ Open to staff: questions nobody can open
const LOST = (id: string, day: string, m: Q = {}): Row[] => q(id, { limit: [ZINHLE], at: `${day}T08:00:00.000Z`, words: 'Secret words', ...m });
const HR = (...ids: string[]) => hrList(Object.fromEntries(['hr-a', 'hradmin-a', 'hrtwo-a', 'hrthree-a', 'paperless-a', 'nameless-a'].map((n) => [n, ids.includes(n) ? 'in' : 'out'])));
const posts = (s: Server) => s.posts('/limit').map((c) => [c.path, c.body]);
const cardText = async (page: Page) => squeeze(await textOf(card(page, W.W6.card)));

test.describe('NH-472 step A · Open to staff, questions nobody can open', () => {
  for (const isOpen of [true, false]) {
    test(`AC-25 Each question with its date only and the people in HR; two are ticked and saved, and its line is gone; ${isOpen ? 'the help desk is open' : 'before it is open'}`, async ({ w, s }) => {
      const { page } = w;
      await go(w, s, 'open', [...open(A, isOpen), ...answered({}), ...LOST('q1', '2027-01-05'), ...LOST('q2', '2027-01-06', { topic: LETTERS })], { people: Z, users: HR('hr-a', 'hrtwo-a', 'hrthree-a') });
      const box = card(page, W.W6.card);
      await expect(words(box, W.W6.line)).toBeVisible();
      await inOrder(box, [W.W6.row('5 January 2027'), W.W6.row('6 January 2027')], 'oldest first');
      const one = stuckOn(page, '6 January 2027');
      await expect(one.getByRole('group', { name: W.W6.field, exact: true }).or(one.getByRole('combobox', { name: W.W6.field, exact: true })).first(), 'the choice has its name').toBeVisible();
      for (const name of ['Nandi Buthelezi', 'Lerato Mokoena', 'Palesa Radebe']) await expect(tick(one, name)).not.toBeChecked();
      expect(await cardText(page), 'nothing about the question').not.toMatch(/Secret|Sipho|Zinhle|Topic |q2/);
      await fits(page, main(page), 'questions nobody can open');
      await readable(page, 'main', 'questions nobody can open');
      await tick(one, 'Nandi Buthelezi').check();
      await tick(one, 'Lerato Mokoena').check();
      await expect(tick(stuckOn(page, '5 January 2027'), 'Nandi Buthelezi'), 'each question has its own choice').not.toBeChecked();
      await tick(stuckOn(page, '5 January 2027'), 'Palesa Radebe').check();
      await press(one, W.W6.save).click();
      await expect(words(main(page), W.W6.row('6 January 2027'))).toHaveCount(0);
      await expect(words(main(page), W.W6.row('5 January 2027'))).toBeVisible();
      expect(posts(s).map(([p, b]) => [p, { ...(b as any), people: [...(b as any).people].sort() }])).toEqual([['/hr/questions/q2/limit', { people: ['hr-a', 'hrtwo-a'] }]]);
      expect([...(await s.head('q2')).limit].sort()).toEqual(['hr-a', 'hrtwo-a']);
      const last = stuckOn(page, '5 January 2027');
      await tick(last, 'Palesa Radebe').check();
      await press(last, W.W6.save).dblclick();
      await expect(card(page, W.W6.card), 'the last one: the card is gone').toHaveCount(0);
      expect(posts(s).length, 'pressed twice, sent once').toBe(2);
    });
  }
  test('AC-25 It cannot be saved, by a fault or because the server refuses: the ordinary line, the ticks stay, and saving again works', async ({ w, s }) => {
    const { page } = w;
    await go(w, s, 'open', [...answered({}), ...LOST('q1', '2027-01-05', { asker: 'hr-a' })], { people: Z, users: HR('hr-a', 'hrtwo-a') });
    const one = stuckOn(page, '5 January 2027');
    s.next('POST', /\/limit$/, 500);
    await tick(one, 'Nandi Buthelezi').check();
    await press(one, W.W6.save).click();
    await expect(words(main(page), W.failed)).toBeVisible();
    await expect(tick(one, 'Nandi Buthelezi')).toBeChecked();
    await press(one, W.W6.save).click();
    await expect.poll(() => s.posts('/limit').map((c) => c.status), 'she asked it herself, and nothing says so').toEqual([500, 400]);
    await expect(words(main(page), W.failed)).toBeVisible();
    await expect(tick(one, 'Nandi Buthelezi')).toBeChecked();
    await fits(page, main(page), 'a failed save');
    await tick(one, 'Lerato Mokoena').check();
    await press(one, W.W6.save).click();
    await expect(card(page, W.W6.card)).toHaveCount(0);
    await expect(words(main(page), W.failed), 'the line goes with it').toHaveCount(0);
    expect((await s.head('q1')).limit).toEqual(['hrtwo-a']);
  });
  test('AC-25 Nobody in HR can sign in: no choice and no button, but what to do first', async ({ w, s }) => {
    const { page } = w;
    await go(w, s, 'open', [...answered({}), ...LOST('q1', '2027-01-05')], { people: Z, users: HR() });
    const box = card(page, W.W6.card);
    await expect(words(box, W.W14)).toBeVisible();
    await expect(words(box, W.W6.row('5 January 2027'))).toBeVisible();
    await expect(box.getByRole('checkbox').or(box.getByRole('button')).or(box.getByRole('combobox'))).toHaveCount(0);
    await fits(page, main(page), 'nobody in HR');
  });
  test('AC-25 The only person in HR asked something: the line with its date; nothing stuck: no card and no line; a failed load shows neither', async ({ w, s }) => {
    const { page } = w;
    await go(w, s, 'open', [...answered({}), ...q('own', { asker: 'hr-a', topic: null, at: '2027-01-06T08:00:00.000Z', words: 'Secret words' })], { users: HR('hr-a'), before: () => s.next('GET', /^\/settings\/ready$/, 500) });
    await expect(words(main(page), W.wrong).first()).toBeVisible();
    await expect(words(main(page), /can only be opened by/)).toHaveCount(0);
    await press(main(page), W.again).click();
    await expect(words(main(page), W.W7('6 January 2027'))).toBeVisible();
    await expect(main(page)).not.toContainText(/Secret|Nandi/);
    await expect(main(page).getByRole('checkbox')).toHaveCount(0);
    await fits(page, main(page), 'the only person in HR');
    await s.they(assign(WHO.hrAdmin, { version: 1, person_id: NOMSA }, { users: HR('hr-a', 'hradmin-a') } as never, 'own'));
    await reopen(page, 'open');
    await expect(words(main(page), 'The help desk is open to staff').first()).toBeVisible();
    await expect(words(main(page), /can only be opened by/).or(card(page, W.W6.card))).toHaveCount(0);
  });
  test('AC-25 The only person in HR asked two things: a line for each, with its date', async ({ w, s }) => {
    const { page } = w;
    const own = (id: string, day: string) => q(id, { asker: 'hr-a', topic: null, at: `${day}T08:00:00.000Z`, words: 'Secret words' });
    await go(w, s, 'open', [...answered({}), ...own('one', '2027-01-05'), ...own('two', '2027-01-06')], { users: HR('hr-a') });
    await expect(words(main(page), W.W7('5 January 2027'))).toBeVisible();
    await expect(words(main(page), W.W7('6 January 2027'))).toBeVisible();
  });
});
