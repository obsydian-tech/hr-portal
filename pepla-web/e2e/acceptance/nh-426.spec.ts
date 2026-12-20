import type { Locator, Page } from '@playwright/test';
import { ON_DEV, expect, test as base, type Login } from './support/fixtures';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { ModulesFake } from './support/mod-02/modules-fake';
import { PeopleFake } from './support/nh-369/people-fake';
import { DocumentsFake } from './support/documents-fake';
import { RecordFake, answer, type RecordAnswer } from './support/nh-370/record-fake';

/**
 * NH-426: a manager change shows in Recent changes on the HR record page /hr/people/:id (spec onboarding-cards/specs/NH-426.md,
 * AC-1 to AC-5; decisions D-426.1 to D-426.4). The server writes the history line as `manager` (Change job and rehire), the page
 * only knew `manager_name`, so the line was dropped. Every test opens the app at 1280 and 390 against the NH-370 record stand-in
 * (support/nh-370/record-fake.ts, reused unchanged) and gives it `recent_changes` the way personGet sends them: field, at, by
 * and nothing else. AC-4 is judged at 390 only. No dev test: the server side is already locked by nh-370 and nh-372.
 * No word is new: the line is the page's existing "{date} · {label} changed by {name}". Nothing here calls AWS, Bedrock or any paid AI.
 */
type Fixtures = { rec: RecordFake | null; people: PeopleFake | null; modules: ModulesFake | null; docs: DocumentsFake | null };
const test = base.extend<Fixtures>({
  rec: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new RecordFake(); await f.install(context); await use(f); }, { auto: true }],
  people: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new PeopleFake(); await f.install(context); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
  docs: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new DocumentsFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
});
const screen = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins.');
const main = (page: Page) => page.locator('main');
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const h2 = (page: Page, name: string) => main(page).getByRole('heading', { level: 2, name, exact: true });
/** The lines of the Recent changes list, in the order shown: every list item on the Overview that reads "<date> · <thing> changed...". */
const lines = async (page: Page): Promise<string[]> =>
  (await main(page).getByRole('listitem').filter({ hasText: / · .* changed( by .*)?$/ }).allInnerTexts()).map(clean);

/** The server's own words for a history line (personGet sends field, at and by, never old or new). */
const line = (field: string, at: string, by?: string) => ({ field, at, ...(by ? { by } : {}) });
const NALEDI = 'Naledi Sithole';

async function signInAs(page: Page, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, who: Login): Promise<void> {
  if (cognito && cognito.subOf(who.email) === undefined) cognito.addAccount(who as unknown as FakeAccount);
  modules?.assign(who.email, 'A');
  await signIn.open();
  await signIn.signInAs(who);
  await expect(page).toHaveURL(/\/hr$/, { timeout: 20_000 });
}
/** Sign in as HR and open a record holding the given recent changes. */
async function openWith(page: Page, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, rec: RecordFake, hr: Login, id: string, changes: unknown[], over: Partial<RecordAnswer> = {}): Promise<void> {
  rec.records.set(id, answer({ person: { person_id: id }, recent_changes: changes as any, ...over }));
  await signInAs(page, signIn, cognito, modules, hr);
  await page.goto(`/hr/people/${id}`);
  await expect(h2(page, 'Recent changes')).toBeVisible();
}

test.describe('NH-426 a manager change shows in Recent changes (1280 and 390)', () => {
  test('AC-1 Real field: a history line whose field is exactly `manager`, as the server sends it, shows as "Manager changed by {name}" with its date', async ({ page, signIn, cognito, modules, rec, hr }) => {
    screen();
    await openWith(page, signIn, cognito, modules, rec!, hr, 'p-m1', [line('manager', '2026-12-09T08:14:00Z', NALEDI)]);
    expect(await lines(page), 'the manager line is not left out').toEqual(['9 Dec 2026, 10:14 · Manager changed by Naledi Sithole']);
    // Without a name the line is the page's usual "... changed" (D-426.2).
    rec!.records.set('p-m1b', answer({ person: { person_id: 'p-m1b' }, recent_changes: [line('manager', '2026-12-08T09:00:00Z')] as any }));
    await page.goto('/hr/people/p-m1b');
    await expect(h2(page, 'Recent changes')).toBeVisible();
    expect(await lines(page), 'no name: the line ends at "changed"').toEqual(['8 Dec 2026, 11:00 · Manager changed']);
    await expect(main(page).getByText('No changes yet', { exact: true })).toHaveCount(0);
  });

  test('AC-2 Older name still works: a history line whose field is `manager_name` still shows as "Manager changed"', async ({ page, signIn, cognito, modules, rec, hr }) => {
    screen();
    await openWith(page, signIn, cognito, modules, rec!, hr, 'p-m2', [line('manager_name', '2026-12-09T08:14:00Z', NALEDI)]);
    expect(await lines(page), 'the older field name is still labelled').toEqual(['9 Dec 2026, 10:14 · Manager changed by Naledi Sithole']);
  });

  test('AC-3 Mixed list, order kept: Job title, Manager and Salary lines show in the order the server sent them, and an unknown field between them is still left out', async ({ page, signIn, cognito, modules, rec, hr }) => {
    screen();
    await openWith(page, signIn, cognito, modules, rec!, hr, 'p-m3', [
      line('job_title', '2026-12-09T08:14:00Z', NALEDI),
      line('nickname', '2026-12-09T08:14:00Z', NALEDI),
      line('manager', '2026-12-09T08:14:00Z', NALEDI),
      line('nickname', '2026-12-08T08:00:00Z', NALEDI),
      line('salary', '2026-12-07T10:00:00Z', NALEDI),
    ]);
    expect(await lines(page), 'three lines, the server\'s order, the unknown field left out').toEqual([
      '9 Dec 2026, 10:14 · Job title changed by Naledi Sithole',
      '9 Dec 2026, 10:14 · Manager changed by Naledi Sithole',
      '7 Dec 2026, 12:00 · Salary changed by Naledi Sithole',
    ]);
    await expect(main(page).getByText(/nickname/i), 'the unknown field is not named anywhere').toHaveCount(0);
  });

  test('AC-4 Phone: at 390 the "Manager changed" line is fully on the screen, not under the top bar and not cut, and the page does not scroll sideways', async ({ page, signIn, cognito, modules, rec, hr }) => {
    screen();
    test.skip((page.viewportSize()?.width ?? 1280) >= 768, 'Judged at 390 only.');
    await openWith(page, signIn, cognito, modules, rec!, hr, 'p-m4', [line('manager', '2026-12-09T08:14:00Z', NALEDI)]);
    const el: Locator = main(page).getByRole('listitem').filter({ hasText: 'Manager changed by Naledi Sithole' });
    await expect(el, 'one such line').toHaveCount(1);
    await el.scrollIntoViewIfNeeded();
    await expect(el).toBeVisible();
    const box = (await el.boundingBox())!;
    const width = page.viewportSize()!.width;
    expect(box.x, 'not cut off on the left').toBeGreaterThanOrEqual(-1);
    expect(box.x + box.width, 'not cut off on the right').toBeLessThanOrEqual(width + 1);
    expect(await el.evaluate((n) => n.scrollWidth - n.clientWidth), 'the words are not clipped inside their box').toBeLessThanOrEqual(1);
    const nav = page.locator('pp-top-navigation');
    const bar = (await nav.count()) ? await nav.first().boundingBox() : null;
    if (bar) expect(box.y, 'not under the top bar').toBeGreaterThanOrEqual(bar.y + bar.height - 1);
    expect(await el.evaluate((n) => { const r = n.getBoundingClientRect(); const t = document.elementFromPoint(r.left + Math.min(r.width / 2, 40), r.top + r.height / 2); return !!t && (t === n || n.contains(t)); }), 'not covered by anything').toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'the page does not scroll sideways').toBeLessThanOrEqual(0);
  });

  test('AC-5 No values: even when the answer carries an old and a new manager name on the line, the page shows only the usual line and neither name', async ({ page, signIn, cognito, modules, rec, hr }) => {
    screen();
    // The server sends no old or new (nh-370, nh-372-hr); this guards the page against ever printing them (D-426.4).
    await openWith(page, signIn, cognito, modules, rec!, hr, 'p-m5', [{ ...line('manager', '2026-12-09T08:14:00Z', NALEDI), old: 'Sipho Dube', new: 'Refilwe Khumalo' }]);
    expect(await lines(page)).toEqual(['9 Dec 2026, 10:14 · Manager changed by Naledi Sithole']);
    const text = clean(await page.locator('body').innerText());
    const html = await page.content();
    for (const name of ['Sipho Dube', 'Refilwe Khumalo']) {
      expect(text, `${name} is not on the screen`).not.toContain(name);
      expect(html, `${name} is not in the page`).not.toContain(name);
    }
  });
});
