import type { Page } from '@playwright/test';
import { ON_DEV, expect, test as base, type Login } from './support/fixtures';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { ModulesFake } from './support/mod-02/modules-fake';
import { PeopleFake, type FakePerson } from './support/nh-369/people-fake';

/**
 * NH-506 People (HR): the search box keeps the space when a person pauses between two names (spec onboarding-cards/specs/NH-506.md,
 * green; card notes cards/nh-506.md). The app runs against NH-369's people stand-in at 1280 and 390. No dev test: nothing on the
 * server changes. Nothing here calls Bedrock or any paid AI.
 */

type Fixtures = { people: PeopleFake | null; modules: ModulesFake | null };
const test = base.extend<Fixtures>({
  people: [
    async ({ context }, use) => {
      if (ON_DEV) return use(null);
      const fake = new PeopleFake();
      await fake.install(context);
      await use(fake);
    },
    { auto: true },
  ],
  modules: [
    async ({ context, cognito }, use) => {
      if (ON_DEV) return use(null);
      const fake = new ModulesFake((email) => cognito!.subOf(email));
      await fake.install(context);
      await use(fake);
    },
    { auto: true },
  ],
});
const screen = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the people stand-in.');

const P = (id: string, first: string, last: string): FakePerson => ({ person_id: id, first_name: first, last_name: last, status: 'ACTIVE', job_title: 'Baker', department: 'Production', manager_name: 'Pieter van Wyk', start_date: '2025-03-01' });
const EVERYONE: FakePerson[] = [P('p-naledi', 'Naledi', 'Khoza'), P('p-thandi', 'Thandi', 'Mokoena'), P('p-sipho', 'Sipho', 'Dube'), P('p-ayesha', 'Ayesha', 'Khumalo')];

const main = (page: Page) => page.locator('main');
const table = (page: Page) => main(page).getByRole('table', { name: 'People', exact: true });
const rows = (page: Page) => table(page).locator('tbody tr');
const search = (page: Page) => main(page).getByRole('searchbox', { name: 'Search', exact: true });
const statusSelect = (page: Page) => main(page).getByRole('combobox', { name: 'Status', exact: true });
const exportButton = (page: Page) => main(page).getByRole('button', { name: 'Export', exact: true });
const urlQ = (page: Page) => new URL(page.url()).searchParams.get('q');
const lists = (people: PeopleFake) => people.listCalls().length;
const lastQ = (people: PeopleFake) => people.listCalls().at(-1)?.query['q'];

/** Longer than the page's 300 ms wait after the last key, with room for the call and the redraw. */
const PAUSE = 900;
const pause = (page: Page) => page.waitForTimeout(PAUSE);
/** A new list call since `before`, then time for its answer to be drawn and copied back into the page. */
async function listedAgain(page: Page, people: PeopleFake, before: number, what: string): Promise<void> {
  await expect.poll(() => lists(people), { message: `${what}: the list is read again` }).toBeGreaterThan(before);
  await pause(page);
}

async function openPeople(page: Page, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, people: PeopleFake | null, hr: Login): Promise<void> {
  people!.people = EVERYONE;
  if (cognito && cognito.subOf(hr.email) === undefined) cognito.addAccount(hr as unknown as FakeAccount);
  modules?.assign(hr.email, 'A');
  await signIn.open();
  await signIn.signInAs(hr);
  await expect(page).toHaveURL(/\/hr$/, { timeout: 20_000 });
  await page.goto('/hr/people');
  await expect(rows(page), 'everyone is listed').toHaveCount(EVERYONE.length, { timeout: 20_000 });
}

/**
 * The fault, as a person meets it: "Naledi " typed in one go, a pause, then "Khoza". The FIRST pause must come after the space: a pause
 * after "Naledi" as well hides the fault (the address does not change the second time, so nothing is copied back into the box).
 */
async function typeNameWithPause(page: Page, people: PeopleFake): Promise<void> {
  const before = lists(people);
  await search(page).pressSequentially('Naledi ', { delay: 30 });
  await listedAgain(page, people, before, 'after "Naledi "');
  await expect(search(page), 'after the pause the box still holds "Naledi " with its space').toHaveValue('Naledi ');
  const then = lists(people);
  await search(page).pressSequentially('Khoza', { delay: 30 });
  await listedAgain(page, people, then, 'after "Khoza"');
}

/** The box, the address, the last list call and the rows all hold the two names. */
async function holdsBothNames(page: Page, people: PeopleFake, when: string): Promise<void> {
  await expect(search(page), `${when}: the box`).toHaveValue('Naledi Khoza');
  expect(urlQ(page), `${when}: the address`).toBe('Naledi Khoza');
  expect(lastQ(people), `${when}: the last list call`).toBe('Naledi Khoza');
  await expect(rows(page), `${when}: the one matching person`).toHaveCount(1);
  await expect(rows(page), `${when}: it is Naledi Khoza`).toContainText('Naledi Khoza');
}

test.describe('NH-506 People search keeps the space (1280 and 390)', () => {
  test.beforeEach(screen);

  test('AC-1 "Naledi " in one go, a pause, then "Khoza": the box keeps the space, the list is asked for "Naledi Khoza" and the one matching person shows', async ({ page, signIn, cognito, modules, people, hr }) => {
    await openPeople(page, signIn, cognito, modules, people, hr);
    await typeNameWithPause(page, people!);
    await holdsBothNames(page, people!, 'at the end');
  });

  test('AC-2 Only spaces: from an empty box no search and no new list call; after a search the search leaves the address and the call, and the full list shows', async ({ page, signIn, cognito, modules, people, hr }) => {
    await openPeople(page, signIn, cognito, modules, people, hr);
    const before = lists(people!);
    await search(page).pressSequentially('   ', { delay: 30 });
    await pause(page);
    expect(urlQ(page), 'from an empty box: no q in the address').toBeNull();
    expect(lists(people!), 'from an empty box: no new list call').toBe(before);
    await expect(rows(page), 'from an empty box: the full list').toHaveCount(EVERYONE.length);

    await search(page).fill('Naledi');
    await expect(rows(page), 'a search').toHaveCount(1);
    expect(urlQ(page)).toBe('Naledi');
    const searched = lists(people!);
    await search(page).fill('   ');
    await listedAgain(page, people!, searched, 'only spaces after a search');
    expect(urlQ(page), 'after a search: no q in the address').toBeNull();
    expect(lastQ(people!), 'after a search: no q in the call').toBeUndefined();
    await expect(rows(page), 'after a search: the full list').toHaveCount(EVERYONE.length);
  });

  test('AC-3 With "Naledi Khoza" searched: Status then Back, the person then Back, and a reload each keep the two names in the box, the address and the call', async ({ page, signIn, cognito, modules, people, hr }) => {
    await openPeople(page, signIn, cognito, modules, people, hr);
    await typeNameWithPause(page, people!);
    await holdsBothNames(page, people!, 'after typing');

    let n = lists(people!);
    await statusSelect(page).selectOption({ label: 'Active' });
    await listedAgain(page, people!, n, 'Status changed');
    await expect(page).toHaveURL(/[?&]status=ACTIVE(&|$)/);
    n = lists(people!);
    await page.goBack();
    await expect(page).not.toHaveURL(/status=/);
    await listedAgain(page, people!, n, 'Back after Status');
    await holdsBothNames(page, people!, 'Back after Status');

    await table(page).getByRole('link', { name: 'Naledi Khoza', exact: true }).click();
    await expect(page, 'the person is open').toHaveURL(/\/hr\/people\/p-naledi$/);
    n = lists(people!);
    await page.goBack();
    await expect(page).toHaveURL(/\/hr\/people\?/);
    await listedAgain(page, people!, n, 'Back from the person');
    await holdsBothNames(page, people!, 'Back from the person');

    n = lists(people!);
    await page.reload();
    await listedAgain(page, people!, n, 'reload');
    await holdsBothNames(page, people!, 'reload');
  });

  test('AC-4 No outer spaces are sent: with "Naledi " in the box the list call and Export both ask for "Naledi", and so does an address with spaces on both sides', async ({ page, signIn, cognito, modules, people, hr }) => {
    await openPeople(page, signIn, cognito, modules, people, hr);
    const asksFor = async (box: string) => {
      await expect(search(page), 'what is in the box').toHaveValue(box);
      expect(lastQ(people!), `box "${box}": the list call`).toBe('Naledi');
      const n = people!.exportCalls().length;
      await exportButton(page).click();
      await expect.poll(() => people!.exportCalls().length, { message: 'Export calls once' }).toBe(n + 1);
      expect(people!.exportCalls().at(-1)!.query['q'], `box "${box}": Export`).toBe('Naledi');
    };
    // Here the pause before the space is wanted: the box then holds the space whether or not the fault is fixed, so this test judges
    // only what is sent. The second wait gives the page time to read the list again, which it may or may not do (D-506.2).
    await search(page).pressSequentially('Naledi', { delay: 30 });
    await expect(rows(page)).toHaveCount(1);
    await search(page).pressSequentially(' ', { delay: 30 });
    await pause(page);
    await asksFor('Naledi ');

    const n = lists(people!);
    await page.goto('/hr/people?q=%20Naledi%20');
    await listedAgain(page, people!, n, 'an address with outer spaces');
    await expect(rows(page)).toHaveCount(1);
    await asksFor(' Naledi ');
  });
});
