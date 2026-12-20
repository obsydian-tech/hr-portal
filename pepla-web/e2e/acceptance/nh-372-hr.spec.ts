import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { ON_DEV, expect, test as base, type Login } from './support/fixtures';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { ModulesFake } from './support/mod-02/modules-fake';
import { RecordFake, answer, type RecordAnswer } from './support/nh-370/record-fake';
import {
  A, B, GET_KEYS, GET_REFUSED, NOT_HR, PERSON_KEYS, call, ct, hist, pay, pid, profile, req, secure, show, whole, type Row, type Run,
} from './support/nh-370/world';
import { NH370_PROJECTION } from './support/nh-372/hr-record';

/**
 * NH-372 step C (ER-08): HR's record shows what the employee keeps up themselves (spec onboarding-cards/specs/NH-372.md, D-372.19, D-372.20,
 * AC-23 and AC-24). AC-23 runs NH-370's real personGet handler through NH-370's stand-in (support/nh-370/world.ts), once, at 1280. AC-24 opens
 * HR's record page against NH-370's record stand-in at 1280 and 390. "changed by {name}" (W-372.5) and "No emergency contacts yet" (W-372.2) are
 * tested as written; if Iggie changes one, a child lock moves that line. Nothing here calls AWS, Bedrock or any paid AI.
 */
type Fixtures = { rec: RecordFake | null; modules: ModulesFake | null };
const test = base.extend<Fixtures>({
  rec: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new RecordFake(); await f.install(context); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
});
const once = (t: import('@playwright/test').TestInfo) => test.skip(t.project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at one width, before merge: it runs a handler.');
const screen = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins.');
const asJson = (r: Run) => `${r.status} ${r.raw.slice(0, 300)} ${r.error ? JSON.stringify(r.error).slice(0, 600) : ''}`;
const keys = (o: unknown) => Object.keys((o ?? {}) as object).sort();
const RESOLVED = (q: any): string[] => String(q.input.ProjectionExpression ?? '').split(',').map((p) => p.trim()).filter(Boolean)
  .map((p) => p.split('.').map((seg) => (seg.startsWith('#') ? q.input.ExpressionAttributeNames?.[seg] ?? seg : seg)).join('.'));

const P1 = { id: pid(1) };
const ADDRESS = '14 Bree Street, Cape Town, 8001';
const CONTACTS = [{ name: 'Sizwe Mokoena', relationship: 'Brother', phone: '083 555 0192' }, { name: 'Ayanda Khumalo', relationship: '', phone: '084 555 0177' }];
/** A person as My details stores them (D-372.6): a text address and a list of contacts. */
const person = (extra: Record<string, unknown> = {}): Row[] => [profile({ ...P1, extra: { address: ADDRESS, emergency_contact: CONTACTS, ...extra } }), ...whole(P1).slice(1)];
const named = (r: Row, name: string | null): Row => (name === null ? r : { ...r, changed_by_name: { S: name } });

test.describe('NH-372 HR record additions, server (runs personGet once, at 1280)', () => {
  test('AC-23 personGet adds the two fields: the projection adds exactly address, emergency_contact and changed_by_name; the answer adds person.address, emergency_contacts and recent_changes[].by, and still never old, new, ct, salary or another "never" name; HR only and the company walk as NH-370', async ({}, testInfo) => {
    once(testInfo);
    const rows: Row[] = [
      ...person(), pay(P1, '2026-09-01'), req(P1, '2026-12-03T10:00:00.000Z', 'r-1'),
      named(hist(P1, '2026-12-09T08:14:00.000Z', 'h-2', 'address', { old: 'OLD-ADDRESS-X', neu: ADDRESS }), 'Thandiwe Mokoena'),
      hist(P1, '2026-11-20T08:00:00.000Z', 'h-1', 'phone'), show(P1, '2026-10-01T08:00:00.000Z', 's-1', 'id_number'),
    ];
    const r = call({ route: 'get' }, { rows });
    expect(r.status, asJson(r)).toBe(200);
    expect(r.queries.length, 'one Query, as NH-370').toBe(1);
    const names = RESOLVED(r.queries[0]!);
    expect.soft(names.filter((n) => !NH370_PROJECTION.includes(n)).sort(), 'the projection adds exactly these three').toEqual(['address', 'changed_by_name', 'emergency_contact', 'open_employment']); // child lock nh-372-hr.2 (NH-376): D-376.17/S-3 adds open_employment to personGet's projection; nothing else
    expect.soft(NH370_PROJECTION.filter((n) => !names.includes(n)), 'and keeps every NH-370 name').toEqual([]);
    // The answer.
    expect.soft(keys(r.body), 'the top level gains emergency_contacts').toEqual([...GET_KEYS, 'emergency_contacts', 'employments'].sort()); // child lock nh-372-hr.2 (NH-376): employments is the count T-376A.1 adds
    expect.soft(keys(r.body.person), 'person gains address').toEqual([...PERSON_KEYS, 'address'].sort());
    expect.soft(r.body.person.address, 'person.address').toBe(ADDRESS);
    expect.soft(r.body.emergency_contacts, 'emergency_contacts in the order given, the D-372.7 shape').toEqual([{ name: 'Sizwe Mokoena', relationship: 'Brother', phone: '083 555 0192' }, { name: 'Ayanda Khumalo', relationship: null, phone: '084 555 0177' }]);
    expect.soft(r.body.recent_changes, 'each change gains by: the name, or null').toEqual([
      { field: 'address', at: '2026-12-09T08:14:00.000Z', by: 'Thandiwe Mokoena' },
      { field: 'phone', at: '2026-11-20T08:00:00.000Z', by: null },
    ]);
    for (const line of r.body.recent_changes) expect.soft(keys(line), 'a change line holds field, at and by only').toEqual(['at', 'by', 'field']);
    const none = call({ route: 'get' }, { rows: [profile({ ...P1, extra: { address: undefined, emergency_contact: undefined } }), ...whole(P1).slice(1)] });
    expect.soft([none.body?.person?.address, none.body?.emergency_contacts], 'nothing stored: null and []').toEqual([null, []]);
    // Still never: the stand-in answers everything.
    const loose = call({ route: 'get' }, { rows, ignoreProjection: true });
    expect(loose.status, asJson(loose)).toBe(200);
    for (const v of [ct('9407145012088'), ct('3200000'), '9407145012088', '62001234417', 'NEW-REQUEST-VALUE-0001', 'OLD-VALUE-X', 'NEW-VALUE-Y', 'OLD-ADDRESS-X', 'hash-of-the-account-0001', 'sub-user-of-the-person', '32000.00']) {
      expect.soft(loose.raw.includes(v), `the answer holds no ${v.slice(0, 24)}`).toBe(false);
    }
    expect.soft(loose.raw, 'no ciphertext key').not.toMatch(/"ct"/);
    expect.soft(JSON.stringify(loose.body.recent_changes), 'no old or new in a change line').not.toMatch(/"old"|"new"/);
    for (const v of [ADDRESS, 'Sizwe Mokoena', '083 555 0192']) expect.soft(loose.all.includes(v), `no log line holds ${v.slice(0, 20)}`).toBe(false);
    // HR only.
    for (const who of NOT_HR) {
      const x = call({ route: 'get', who }, { rows });
      expect.soft([x.status, x.body, x.dynamo.length], `${who}: 403 with NH-370's words and no read`).toEqual([403, GET_REFUSED, 0]);
      expect.soft(x.raw, `${who}: no address`).not.toContain('Bree');
    }
    // The company walk: B on A's id gets the same 404 as a made-up id; B's twin answers B's own values.
    const made = call({ route: 'get', who: 'hrB', id: pid(99) }, { rows });
    const bOnA = call({ route: 'get', who: 'hrB' }, { rows });
    expect.soft([bOnA.status, bOnA.body], 'B on an A-only id: the same 404 as a made-up id').toEqual([made.status, made.body]);
    expect.soft(bOnA.raw, 'and no address of A').not.toContain('Bree');
    const twin = [profile({ id: P1.id, tenant: B, first: 'Bella', last: 'Twin', extra: { address: '1 B Road, Durban, 4001', emergency_contact: [{ name: 'B Contact', relationship: 'Aunt', phone: '082 000 0001' }] } }), secure({ id: P1.id, tenant: B }, { id_number: { plain: '8001015009087' } })];
    const bOwn = call({ route: 'get', who: 'hrB' }, { rows: [...rows, ...twin] });
    expect.soft([bOwn.status, bOwn.body?.person?.address, bOwn.body?.emergency_contacts?.[0]?.name], 'B reads B\'s own twin').toEqual([200, '1 B Road, Durban, 4001', 'B Contact']);
    const aOwn = call({ route: 'get', who: 'hrA' }, { rows: [...rows, ...twin] });
    expect.soft([aOwn.body?.person?.address, JSON.stringify(aOwn.body).includes('B Contact')], 'A reads only A').toEqual([ADDRESS, false]);
    void A;
  });
});

// ---------------------------------------------------------------- AC-24 the Personal tab and Recent changes

const main = (page: Page) => page.locator('main');
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
// Child lock nh-372-hr.1 (NH-371 D-371.29): Contact and Emergency contacts become edit cards (pp-section-card, level-three heading).
const card = (page: Page, name: string) => main(page).locator('pp-card, pp-section-card').filter({ has: page.getByRole('heading', { name, exact: true }) });
const row = (scope: Locator, term: string): Locator => scope.locator('dt').filter({ hasText: new RegExp(`^\\s*${term}\\s*$`) }).locator('xpath=following-sibling::dd[1]');
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
async function openRecord(page: Page, signIn: any, cognito: CognitoFake | null, modules: ModulesFake | null, hr: Login, path: string): Promise<void> {
  if (cognito && cognito.subOf(hr.email) === undefined) cognito.addAccount(hr as unknown as FakeAccount);
  modules?.assign(hr.email, 'A');
  await signIn.open();
  await signIn.signInAs(hr);
  await expect(page).toHaveURL(/\/hr$/, { timeout: 20_000 });
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15_000 });
}
const put = (rec: RecordFake, a: RecordAnswer) => rec.records.set(a['person'].person_id, a);
const withContacts = (id: string, over: Partial<RecordAnswer> = {}): RecordAnswer => answer({ person: { person_id: id, address: ADDRESS } as any, emergency_contacts: [{ name: 'Sizwe Mokoena', relationship: 'Brother', phone: '083 555 0192' }], ...over } as any);

test.describe('NH-372 HR record additions, page (1280 and 390)', () => {
  test('AC-24 Personal tab and Recent changes: a Home address row in Contact; an Emergency contacts card after Contact with the lines or "No emergency contacts yet"; Recent changes "changed by {name}" when held and NH-370\'s line when not, for address, emergency_contact, phone and personal_email; nothing editable; phone layout and axe as NH-370', async ({ page, signIn, cognito, modules, rec, hr }, testInfo) => {
    screen();
    put(rec!, withContacts('p-hr372', {
      recent_changes: [
        { field: 'address', at: '2026-12-09T08:14:00Z', by: 'Thandiwe Mokoena' },
        { field: 'emergency_contact', at: '2026-12-08T08:00:00Z', by: 'Thandiwe Mokoena' },
        { field: 'phone', at: '2026-12-07T08:00:00Z', by: null },
        { field: 'personal_email', at: '2026-12-06T08:00:00Z' },
      ],
    } as any));
    await openRecord(page, signIn, cognito, modules, hr, '/hr/people/p-hr372');
    const lines = (await main(page).locator('pp-card').filter({ has: page.getByRole('heading', { name: 'Recent changes', exact: true }) }).getByRole('listitem').allInnerTexts()).map(clean);
    expect(lines, 'W-372.5 when the name is held, NH-370\'s line when not').toEqual([
      '9 Dec 2026, 10:14 · Home address changed by Thandiwe Mokoena',
      '8 Dec 2026, 10:00 · Emergency contacts changed by Thandiwe Mokoena',
      '7 Dec 2026, 10:00 · Mobile changed',
      '6 Dec 2026, 10:00 · Personal email changed',
    ]);
    await page.goto('/hr/people/p-hr372?tab=personal');
    await expect(tab(page, 'Personal')).toHaveAttribute('aria-selected', 'true');
    const order = (await main(page).locator('h2, h3').allInnerTexts()).map(clean);
    expect(order.indexOf('Emergency contacts'), 'Emergency contacts comes right after Contact').toBe(order.indexOf('Contact') + 1);
    expect(clean(await row(card(page, 'Contact'), 'Home address').innerText()), 'the Home address row in Contact').toBe(ADDRESS);
    const em = card(page, 'Emergency contacts');
    expect(clean(await row(em, 'Sizwe Mokoena').innerText()), 'the same line as My details').toBe('Brother · 083 555 0192');
    // Child lock nh-372-hr.1: NH-371 adds exactly the three Edit buttons of its Personal cards; nothing else becomes editable,
    // and no field shows until Edit is pressed.
    expect((await main(page).getByRole('button', { name: /^Edit/ }).allInnerTexts()).length, 'only NH-371\'s three Edit buttons').toBeLessThanOrEqual(3);
    expect((await main(page).getByRole('button', { name: /^Edit/ }).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? e.textContent ?? '').map((t) => t.trim()))).filter((n) => !['Edit contact', 'Edit emergency contacts', 'Edit identity'].includes(n)), 'nothing else editable').toEqual([]);
    await expect(main(page).locator('input, textarea, select'), 'no field').toHaveCount(0);
    // Axe and the phone, as NH-370 AC-22 and AC-23.
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.impact}: ${v.id}`), 'axe on Personal').toEqual([]);
    if (testInfo.project.name === 'phone-390') {
      const bar = (await page.locator('pp-top-navigation').boundingBox())!;
      for (const h of ['Contact', 'Emergency contacts']) {
        const l = main(page).getByRole('heading', { name: h, exact: true });
        await l.scrollIntoViewIfNeeded();
        const b = (await l.boundingBox())!;
        expect(b.y, `${h}: not under the top bar`).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
        expect(b.x + b.width, `${h}: inside the screen`).toBeLessThanOrEqual(391);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'nothing scrolls sideways').toBeLessThanOrEqual(0);
    }
    // None held.
    put(rec!, answer({ person: { person_id: 'p-none', address: null } as any, emergency_contacts: [] } as any));
    await page.goto('/hr/people/p-none?tab=personal');
    await expect(card(page, 'Emergency contacts').getByText('No emergency contacts yet', { exact: true }), 'W-372.2').toBeVisible();
    expect(clean(await row(card(page, 'Contact'), 'Home address').innerText()), 'no address: NH-370\'s words').toBe('Not on the record yet');
  });
});
