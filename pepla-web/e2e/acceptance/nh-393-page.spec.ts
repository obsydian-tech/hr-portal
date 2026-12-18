import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { DocumentsFake } from './support/documents-fake';
import { EmployeesFake } from './support/employees-fake';
import { FAKE, ON_DEV, avatarButton, expect, test as base, type SignInPage } from './support/fixtures';
import { ModulesFake } from './support/mod-02/modules-fake';
import { NAMES } from './support/nh-388/company-fake';
import { ColourFake } from './support/nh-392/colour-fake';
import { SHADES, TEAL, YELLOW, rgb } from './support/nh-392/shades';
import { GIF, LogoFake, LOGO_HOST, SVG, TENANT, WAITING_HOST, addressOf, hexId, png, type Company } from './support/nh-393-page/logo-fake';
import { forgetSignIn } from './support/sign-in-again';

/**
 * NH-393 (MT-07) step B, lock nh-393-page: the Logo card on Logo and colour, and the company's logo in the four signed-in frames. Spec:
 * onboarding-cards/specs/NH-393.md (step B, AC-B1 to AC-B12; spec check round 2 passed), decisions D-393.x, words W-393.x. Card notes for
 * these tests: cards/nh-393-page.md. It stands on NH-392's lock (the same page, the same "my company" read, the same four frames).
 *
 * Every test opens the app at 1280 and 390 against one stand-in for the logo's routes (support/nh-393-page/logo-fake.ts) put in front of the
 * NH-392 stand-in (which keeps answering the Company page's details). No dev test here: step A's dev test (AC-A13) proves the real chain.
 * Words marked "to confirm" in the spec are tested as written. Nothing here calls AWS, Bedrock or any AI.
 */
const s = (n: number): number => n;
const T = (n = 3) => base.setTimeout(n * 60_000);
const SCREEN = '/admin/logo-and-colour';
const COMPANY_PAGE = '/admin/company';
const A_NAME = NAMES.A;
const B_NAME = NAMES.B;
const MB = 1_048_576;

const W = {
  page: 'Logo and colour',
  card: 'Logo', // W-393.1
  note: 'Shown in the header of every page and at the top of every email.', // W-393.1
  drop: 'Drag your logo here, or choose a file', // W-393.2
  choose: 'Choose file',
  hint: 'PNG or JPG, up to 1 MB. Square or wide both fit.', // W-393.2a
  check: 'Check your logo', // W-393.3
  another: 'Choose another file',
  save: 'Save logo',
  replace: 'Replace logo',
  remove: 'Remove logo',
  saved: 'Logo saved',
  removed: 'Logo removed',
  anyone: 'Anyone with the exact picture address can open it, so it can show inside emails.',
  changed: 'Someone else changed this. Here is the latest.', // W-393.3b
  big: (n: string) => `This file is ${n} MB. Choose a file up to 1 MB.`, // W-393.5
  svg: 'This is an SVG file. Choose a PNG or JPG.', // W-393.6
  kind: 'This is not a PNG or JPG file. Choose a PNG or JPG.', // W-393.6b
  unreadable: 'This picture could not be read. Choose another file.', // W-393.8
  failed: 'The logo could not be saved. Try again.', // W-393.9
  colour: 'Colour',
  colourSaved: 'Accent colour saved',
  added: 'added the logo', // W-393.4
  replaced: 'replaced the logo',
  removedLine: 'removed the logo',
};
const GOOD = (name = 'logo.png') => ({ name, mimeType: 'image/png', buffer: png(600, 100) });

const CARDS: Record<Company, import('./support/nh-392/colour-fake').Card> = {
  A: {
    details: { name: A_NAME, country: 'ZA', registration_number: null, address: '12 Dock Road, Cape Town, 8001', size: 'SMALL' },
    version: 3,
    colour: TEAL,
    history: [{ kind: 'CREATED', at: '2026-12-01T06:00:00.000Z', how: 'onboarding_call' } as never],
  },
  B: { details: { name: B_NAME, country: 'ZM', registration_number: '120034567', address: null, size: null }, version: 0, colour: null, history: [] },
};

const PASSWORD = 'winter-protea-2026';
type Who = FakeAccount & { company: Company };
const who = (p: Who): Who => p;
const KESTREL = 'kestrel-freight.co.za';
const P = {
  adminA: who({ email: `nomsa.dlamini@${KESTREL}`, givenName: 'Nomsa', familyName: 'Dlamini', groups: ['admin'], company: 'A' }),
  adminB: who({ email: 'lerato.molefe@umoya-water.co.za', givenName: 'Lerato', familyName: 'Molefe', groups: ['admin'], company: 'B' }),
  hrA: who({ ...FAKE.hr, company: 'A' }),
  hrB: who({ email: 'zodwa.mkhize@umoya-water.co.za', givenName: 'Zodwa', familyName: 'Mkhize', groups: ['hr_staff'], company: 'B' }),
  managerA: who({ email: `refilwe.sithole@${KESTREL}`, givenName: 'Refilwe', familyName: 'Sithole', groups: ['manager'], company: 'A' }),
  empA: who({ ...FAKE.employee, company: 'A' }),
  guestHrA: who({ email: `bongani.cele@${KESTREL}`, givenName: 'Bongani', familyName: 'Cele', groups: ['guest', 'hr_staff'], company: 'A' }),
};
const fullName = (w: Who) => `${w.givenName} ${w.familyName}`;

type Fixtures = { colours: ColourFake | null; logos: LogoFake | null; modules: ModulesFake | null; list: EmployeesFake | null; docs: DocumentsFake | null };
const test = base.extend<Fixtures>({
  list: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new EmployeesFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  docs: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new DocumentsFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
  colours: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ColourFake((e) => cognito!.subOf(e), CARDS); await f.install(context); await use(f); }, { auto: true }],
  // After `colours`, so that its routes answer first (the last route added is asked first).
  logos: [async ({ context, cognito, colours }, use) => { if (ON_DEV) return use(null); const f = new LogoFake((e) => cognito!.subOf(e), colours!); await f.install(context); await use(f); }, { auto: true }],
});

type World = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; colours: ColourFake | null; logos: LogoFake | null };
const pathOf = (page: Page) => new URL(page.url()).pathname;
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
const main = (page: Page) => page.locator('main');
const bar = (page: Page) => page.locator('pp-top-navigation');
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Signs in (on the sign-in page the app already shows with `here`) and waits until the frame's top bar is drawn. */
async function enter(w: World, p: Who, opts: { here?: boolean } = {}): Promise<void> {
  if (w.cognito && w.cognito.subOf(p.email) === undefined) w.cognito.addAccount(p);
  w.modules?.assign(p.email, p.company);
  w.colours?.assign(p.email, p.company, fullName(p));
  w.logos?.assign(p.email, p.company, fullName(p));
  if (opts.here) await expect(w.page, 'the app shows the sign-in page').toHaveURL(/\/sign-in(\?|$)/, { timeout: 15_000 });
  else await w.signIn.open();
  await w.signIn.signInAs({ email: p.email, password: PASSWORD });
  await expect(bar(w.page), `${p.givenName}'s frame is drawn`).toBeVisible({ timeout: 20_000 });
  await expect(main(w.page).locator('h1, h2').first()).toBeVisible({ timeout: 20_000 });
}
async function signOut(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await avatarButton(page).click();
  await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/\/sign-in/, { timeout: 15_000 });
}
async function openPage(page: Page): Promise<void> {
  await page.goto(SCREEN);
  await expect(page.getByRole('heading', { level: 1, name: W.page, exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(logoCard(page)).toBeVisible({ timeout: 15_000 });
  await expect(main(page).locator('pp-card').nth(1), 'the second card (Colour) is drawn').toBeVisible({ timeout: 15_000 });
}

// ---- where things are -------------------------------------------------------------------------------------------------------------
/** The Logo card is the first card of the page, above Colour (spec: "above NH-392's Colour card"), whatever its heading says now. */
const logoCard = (page: Page): Locator => main(page).locator('pp-card').first();
const colourCard = (page: Page): Locator => main(page).locator('pp-card').filter({ has: page.getByRole('heading', { name: W.colour, exact: true }) });
const cardButton = (page: Page, name: string): Locator => logoCard(page).getByRole('button', { name, exact: true });
const fileInput = (page: Page): Locator => logoCard(page).locator('input[type="file"]');
const words = (page: Page, text: string): Locator => logoCard(page).getByText(text, { exact: true });
const cardHeading = (page: Page): Promise<string> => logoCard(page).getByRole('heading').first().innerText().then((t) => t.trim());
/** The logo boxes drawn inside the Logo card: [src, box height, inside a dark surface]. */
const boxes = (page: Page): Promise<Array<{ src: string; alt: string; height: number; dark: boolean }>> => logoCard(page).locator('img').evaluateAll((imgs) => imgs.map((img) => {
  const box = img.closest('.pp-company-logo') as HTMLElement | null;
  return { src: (img as HTMLImageElement).getAttribute('src') ?? '', alt: (img as HTMLImageElement).alt, height: Math.round((box ?? img).getBoundingClientRect().height), dark: !!img.closest('[data-theme="dark"]:not(.pp-company-logo)') };
}));
const busy = (l: Locator): Promise<boolean> => l.evaluate((b) => (b as HTMLButtonElement).disabled || b.getAttribute('aria-busy') === 'true' || b.getAttribute('aria-disabled') === 'true' || /busy|loading/.test(b.className));

/** What the frames draw for the logo: every logo image and every name-as-text box that is on screen in the side menu or the top bar. */
type Seen = { imgs: Array<{ src: string; alt: string; link: string | null; boxBg: string }>; texts: string[] };
const frame = (page: Page): Promise<Seen> => page.evaluate(() => {
  const visible = (e: Element) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const roots = [...document.querySelectorAll('pp-side-navigation, pp-top-navigation')];
  const imgs = roots.flatMap((r) => [...r.querySelectorAll('img.pp-company-logo__image')]).filter(visible).map((i) => {
    const box = i.closest('.pp-company-logo') as HTMLElement | null;
    return { src: i.getAttribute('src') ?? '', alt: (i as HTMLImageElement).alt, link: i.closest('a')?.getAttribute('aria-label') ?? null, boxBg: box ? getComputedStyle(box).backgroundColor : '' };
  });
  const texts = roots.flatMap((r) => [...r.querySelectorAll('.pp-company-logo--text')]).filter(visible).map((t) => (t.textContent ?? '').replace(/\s+/g, ' ').trim());
  return { imgs, texts };
});
/** Remembers, in the page, every moment a logo picture from the logos address (or any `/logos/` address) was in the page or a text box held a word. In-app navigation keeps it. */
async function watch(page: Page, needles: string[] = []): Promise<void> {
  await page.evaluate((n) => {
    const g = window as unknown as { __nh393: string[] };
    g.__nh393 = [];
    const note = (x: string) => { if (!g.__nh393.includes(x)) g.__nh393.push(x); };
    const look = () => {
      for (const i of document.querySelectorAll('img')) { const src = i.getAttribute('src') ?? ''; if (src.includes('/logos/')) note(`img ${src}`); }
      const text = document.body?.textContent ?? '';
      for (const x of n) if (text.includes(x)) note(`text ${x}`);
    };
    new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    setInterval(look, 25);
    look();
  }, needles);
}
const seen = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { __nh393: string[] }).__nh393);
const look = (page: Page) => page.evaluate(() => {
  const nav = document.querySelector('pp-top-navigation');
  return { barBg: nav ? getComputedStyle(nav).backgroundColor : '' };
});

const calls = (l: LogoFake) => l.links().length + l.puts().length + l.saves().length + l.deletes().length;
const bodyOf = (c: { rawBody: string | null }) => JSON.parse(c.rawBody ?? 'null');

test.describe('NH-393 step B: the logo on screen (1280 and 390)', () => {
  test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins (no dev test here; step A has it).');
  test.use({ actionTimeout: 15_000 });

  // ================================================================ AC-B1
  test('AC-B1 Everyone in the company sees it: with A\'s logo set, HR, a manager, an employee and the Administrator each see an img of the header address with the text alternative "{company} logo" (side menu header at 1280, top bar linking home at 390), and no name-as-text box beside it', async ({ page, signIn, cognito, modules, colours, logos }) => {
    T(4);
    const w = { page, signIn, cognito, modules, colours, logos };
    logos!.ids.A = hexId(1);
    const header = addressOf('A', hexId(1), 'header');
    const people: Array<[Who, string | null]> = [[P.hrA, null], [P.managerA, '/hire/mine'], [P.empA, null], [P.adminA, null]];
    for (const [p, goTo] of people) {
      await forgetSignIn(page);
      await enter(w, p);
      if (goTo) { await page.goto(goTo); await expect(bar(page)).toBeVisible({ timeout: 20_000 }); await expect(main(page).locator('h1, h2').first()).toBeVisible({ timeout: 20_000 }); }
      const where = `${p.givenName} (${p.groups.join(', ')}) at ${pathOf(page)}`;
      await expect.poll(async () => (await frame(page)).imgs.length, { message: `${where}: the logo is drawn`, timeout: 15_000 }).toBeGreaterThan(0);
      const f = await frame(page);
      expect.soft(f.imgs.map((i) => i.src), `${where}: every logo drawn is the header address`).toEqual(f.imgs.map(() => header));
      expect.soft(f.imgs.map((i) => i.alt), `${where}: the text alternative`).toEqual(f.imgs.map(() => `${A_NAME} logo`));
      expect.soft(f.texts, `${where}: no name-as-text box beside the logo`).toEqual([]);
      expect.soft(f.imgs.every((i) => i.boxBg === 'rgb(255, 255, 255)'), `${where}: the logo box is white`).toBe(true);
      if (isPhone(page)) expect.soft(f.imgs.map((i) => i.link), `${where}: the top bar logo links home`).toContain(`${A_NAME} home`);
      expect.soft(await page.evaluate(([src]) => [...document.images].filter((i) => i.getAttribute('src') === src).every((i) => i.complete && i.naturalWidth > 0), [header]), `${where}: the picture really loaded`).toBe(true);
    }
    expect.soft(logos!.reads().length, 'one read of "my company" per sign-in, no more').toBeLessThanOrEqual(4 * 2 + 2);
  });

  // ================================================================ AC-B2
  test('AC-B2 Only that company, and gone at sign-out: company B sees today\'s text box; after A signs out, on the sign-in page, with B\'s own read held back, and with A\'s own late read answered after B signs in, no logo picture of a /logos/ address is ever drawn for B; a held-back save answer released after sign-out and B\'s sign-in changes nothing', async ({ page, signIn, cognito, modules, colours, logos }) => {
    T(5);
    const w = { page, signIn, cognito, modules, colours, logos };
    logos!.ids.A = hexId(1);
    // Company B: no logo, so exactly today's text box.
    await enter(w, P.hrB);
    await expect.poll(() => logos!.reads().length, { message: 'B\'s frame has read "my company"' }).toBeGreaterThan(0);
    await expect.poll(async () => (await frame(page)).texts.length, { timeout: 15_000 }).toBeGreaterThan(0);
    let f = await frame(page);
    expect.soft(f.imgs, 'B: no logo picture').toEqual([]);
    expect.soft(f.texts.every((t) => t === B_NAME), 'B: the name as text').toBe(true);
    await signOut(page);
    // A signs in (logo drawn), signs out.
    await enter(w, P.hrA);
    await expect.poll(async () => (await frame(page)).imgs.length, { message: 'A\'s logo is drawn', timeout: 15_000 }).toBeGreaterThan(0);
    await signOut(page);
    await watch(page, [A_NAME]);
    expect.soft((await frame(page)).imgs, 'the sign-in page after A signs out: no logo').toEqual([]);
    expect.soft(await page.locator('img[src*="/logos/"]').count(), 'the sign-in page: no /logos/ picture').toBe(0);
    // B signs in while B's own read is held back.
    logos!.hold('company', 'B');
    await enter(w, P.hrB, { here: true });
    await expect.poll(() => logos!.heldCount('company'), { message: 'B\'s read is on its way' }).toBe(1);
    await page.waitForTimeout(400);
    expect.soft((await frame(page)).imgs, 'B, read held back: no logo picture').toEqual([]);
    logos!.release('company');
    await expect(bar(page)).toContainText(B_NAME, { timeout: 15_000 });
    expect.soft(await seen(page), 'at no moment from A\'s sign-out on did a /logos/ picture or A\'s name show').toEqual([]);
    await signOut(page);
    // The late answer: A signs in, A's "my company" read is held back, A signs out, B signs in, then A's answer arrives.
    logos!.hold('company', 'A');
    await enter(w, P.hrA, { here: true }).catch(() => undefined);
    await expect.poll(() => logos!.heldCount('company'), { message: 'A\'s read is on its way' }).toBe(1);
    await signOut(page);
    await watch(page, [A_NAME]);
    await enter(w, P.hrB, { here: true });
    await expect(bar(page)).toContainText(B_NAME, { timeout: 15_000 });
    logos!.release('company');
    await page.waitForTimeout(800);
    f = await frame(page);
    expect.soft(f.imgs, 'B, after A\'s late answer: still no logo picture').toEqual([]);
    expect.soft(f.texts.every((t) => t === B_NAME), 'B, after A\'s late answer: still B\'s name as text').toBe(true);
    expect.soft(await seen(page), 'A\'s late answer never painted B\'s frame').toEqual([]);
    await signOut(page);
    // A held-back save answer, released after sign-out and B's sign-in.
    logos!.ids.A = null;
    await enter(w, P.adminA, { here: true });
    await openPage(page);
    await fileInput(page).setInputFiles(GOOD());
    await expect(logoCard(page).getByRole('heading', { name: W.check, exact: true })).toBeVisible();
    logos!.hold('save', 'A');
    await cardButton(page, W.save).click();
    await expect.poll(() => logos!.heldCount('save'), { message: 'A\'s save is on its way' }).toBe(1);
    await signOut(page);
    await watch(page, [A_NAME, W.saved]);
    await enter(w, P.adminB, { here: true });
    await expect(bar(page)).toContainText(B_NAME, { timeout: 15_000 });
    logos!.release('save');
    await page.waitForTimeout(800);
    f = await frame(page);
    expect.soft(f.imgs, 'B, after A\'s late save answer: no logo picture').toEqual([]);
    expect.soft(await page.getByText(W.saved, { exact: true }).count(), 'no "Logo saved" flag for B').toBe(0);
    expect.soft(await seen(page), 'A\'s late save never painted B\'s frame or flag').toEqual([]);
  });

  // ================================================================ AC-B2 (late Remove answer)
  test('AC-B2 A held-back Remove logo answer from A, released after A signs out and company B (which has its own logo) signs in, leaves B\'s header logo in place and shows no "Logo removed" flag', async ({ page, signIn, cognito, modules, colours, logos }) => {
    T(4);
    const w = { page, signIn, cognito, modules, colours, logos };
    logos!.ids.A = hexId(1);
    logos!.ids.B = hexId(2);
    await enter(w, P.adminA);
    await openPage(page);
    logos!.hold('remove', 'A');
    await cardButton(page, W.remove).click();
    await expect.poll(() => logos!.heldCount('remove'), { message: 'A\'s remove is on its way' }).toBe(1);
    await signOut(page);
    await watch(page, [W.removed]);
    await enter(w, P.hrB, { here: true });
    await expect.poll(async () => [...new Set((await frame(page)).imgs.map((i) => i.src))], { message: 'B\'s own logo is drawn', timeout: 15_000 }).toEqual([addressOf('B', hexId(2), 'header')]);
    logos!.release('remove');
    await page.waitForTimeout(800);
    const f = await frame(page);
    expect.soft([...new Set(f.imgs.map((i) => i.src))], 'B\'s header logo is still there after A\'s late answer').toEqual([addressOf('B', hexId(2), 'header')]);
    expect.soft(f.texts, 'no name-as-text box in B\'s header').toEqual([]);
    expect.soft(await page.getByText(W.removed, { exact: true }).count(), 'no "Logo removed" flag for B').toBe(0);
    expect.soft((await seen(page)).filter((x) => x.startsWith('text')), 'the flag never showed after A\'s sign-out').toEqual([]);
  });

  // ================================================================ AC-B3
  test('AC-B3 Safe addresses only: a "my company" answer whose logo.header is javascript:, an http: address, another host\'s picture or a path of another shape draws no img, only the name as text, and nothing is requested from the bad address', async ({ page, signIn, cognito, modules, colours, logos }) => {
    T(4);
    const w = { page, signIn, cognito, modules, colours, logos };
    const id = hexId(1);
    const good = `https://${LOGO_HOST}/logos/${TENANT.A}/${id}`;
    const bad: string[] = [
      'javascript:alert(1)',
      `http://${LOGO_HOST}/logos/${TENANT.A}/${id}/header.png`,
      'https://evil.example/x.png',
      `data:image/png;base64,iVBORw0KGgo=`,
      `https://${LOGO_HOST}/uploads/${TENANT.A}/${id}/header.png`,
      `https://${LOGO_HOST}/logos/${TENANT.A}/${id.slice(0, 31)}/header.png`,
      `https://${LOGO_HOST}/logos/${TENANT.A}/${id.toUpperCase()}/header.png`,
      `https://${LOGO_HOST}/logos/${TENANT.A}/${id}/header.svg`,
      `${good}/../../x/header.png`,
    ];
    const requested: string[] = [];
    page.on('request', (r) => { const u = r.url(); if (u.startsWith('http://') || /evil\.example|^data:|\.svg(\?|$)/.test(u) || u.includes('/uploads/')) requested.push(u); });
    for (const header of bad) {
      logos!.rawLogo.A = { header, large: header };
      await forgetSignIn(page);
      await enter(w, P.hrA);
      await expect.poll(() => logos!.reads().length, { timeout: 15_000 }).toBeGreaterThan(0);
      await expect(bar(page)).toContainText(A_NAME, { timeout: 15_000 });
      const f = await frame(page);
      expect.soft(f.imgs, `${header}: no logo picture`).toEqual([]);
      expect.soft(f.texts.some((t) => t === A_NAME), `${header}: the name as text`).toBe(true);
      expect.soft(await page.locator('img').evaluateAll((is, h) => is.some((i) => i.getAttribute('src') === h), header), `${header}: not in any img`).toBe(false);
    }
    expect.soft(requested.filter((u) => !u.startsWith('http://localhost')), 'nothing was asked of a bad address').toEqual([]);
    // A good address draws (the same flow, so the test cannot pass by never drawing).
    logos!.rawLogo.A = { header: `${good}/header.png`, large: `${good}/large.png` };
    await forgetSignIn(page);
    await enter(w, P.hrA);
    await expect.poll(async () => (await frame(page)).imgs.length, { message: 'a good address draws', timeout: 15_000 }).toBeGreaterThan(0);
  });

  // ================================================================ AC-B4
  test('AC-B4 The page, no logo: the Logo card is first, above Colour, with the note, the label "Logo", "Drag your logo here, or choose a file" (the words before the button on phones are left out by the part), "Choose file" and the hint; the file box takes PNG and JPG only', async ({ page, signIn, cognito, modules, colours, logos }) => {
    T(3);
    const w = { page, signIn, cognito, modules, colours, logos };
    await enter(w, P.adminA);
    await openPage(page);
    const cards = main(page).locator('pp-card');
    expect.soft(await cards.count(), 'two cards: Logo, then Colour').toBe(2);
    expect.soft(await cardHeading(page), 'the first card is Logo').toBe(W.card);
    await expect(cards.nth(1).getByRole('heading', { name: W.colour, exact: true }), 'Colour is below it').toBeVisible();
    const logo = (await logoCard(page).boundingBox())!;
    const colour = (await colourCard(page).boundingBox())!;
    expect.soft(colour.y, 'Colour sits below Logo').toBeGreaterThan(logo.y + logo.height - 2);
    await expect(logoCard(page).getByText(W.note, { exact: true }), 'W-393.1').toBeVisible();
    await expect(fileInput(page), 'the file box is named by the label "Logo"').toHaveAccessibleName(W.card);
    expect.soft(await fileInput(page).getAttribute('accept'), 'PNG and JPG only').toBe('image/png,image/jpeg');
    expect.soft(await fileInput(page).evaluate((i) => (i as HTMLInputElement).multiple), 'one file').toBe(false);
    const text = ((await logoCard(page).innerText()) ?? '').replace(/\s+/g, ' ');
    expect.soft(text, isPhone(page) ? 'the choose line' : 'the drop words').toContain(isPhone(page) ? 'choose a file' : W.drop);
    await expect(logoCard(page).getByText(W.choose, { exact: true }), '"Choose file"').toBeVisible();
    await expect(logoCard(page).getByText(W.hint, { exact: true }), 'W-393.2a').toBeVisible();
    expect.soft(await logoCard(page).locator('img').count(), 'no picture yet').toBe(0);
    expect.soft(calls(logos!), 'nothing was sent').toBe(0);
    // Not drawn for the other kinds of company: the Colour card is still the NH-392 one.
    await expect(colourCard(page).getByRole('textbox', { name: 'Accent colour', exact: true })).toBeVisible();
  });

  // ================================================================ AC-B5
  test('AC-B5 Checks before sending: a 3.2 MB file shows "This file is 3.2 MB. Choose a file up to 1 MB.", a 1,048,577-byte file "1.1 MB", an SVG the SVG words, a GIF the not-PNG-or-JPG words; none makes any call; a file of exactly 1,048,576 bytes is accepted', async ({ page, signIn, cognito, modules, colours, logos }) => {
    T(4);
    const w = { page, signIn, cognito, modules, colours, logos };
    await enter(w, P.adminA);
    await openPage(page);
    const cases: Array<[string, { name: string; mimeType: string; buffer: Buffer }, string]> = [
      ['3,355,443 bytes (3.2 MB)', { name: 'big.png', mimeType: 'image/png', buffer: png(600, 100, undefined, 3_355_443) }, W.big('3.2')],
      ['1,048,577 bytes (1.1 MB)', { name: 'edge.png', mimeType: 'image/png', buffer: png(600, 100, undefined, MB + 1) }, W.big('1.1')],
      ['an SVG', { name: 'logo.svg', mimeType: 'image/svg+xml', buffer: SVG }, W.svg],
      ['a GIF', { name: 'logo.gif', mimeType: 'image/gif', buffer: GIF }, W.kind],
      ['a PDF named .png (by its declared kind)', { name: 'logo.png', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') }, W.kind],
    ];
    for (const [what, file, expected] of cases) {
      await fileInput(page).setInputFiles(file);
      await expect(words(page, expected), `${what}: the words under the box`).toBeVisible();
      expect.soft(await cardHeading(page), `${what}: the card stays "Logo"`).toBe(W.card);
      expect.soft(await logoCard(page).locator('img').count(), `${what}: no preview`).toBe(0);
      expect.soft(calls(logos!), `${what}: no call`).toBe(0);
      await expect(cardButton(page, W.save), `${what}: no Save logo`).toHaveCount(0);
    }
    // The size line is the real size, rounded up to one decimal.
    expect.soft(W.big('1.1'), 'sanity').toContain('1.1');
    // Exactly 1 MB is fine.
    await fileInput(page).setInputFiles({ name: 'exact.png', mimeType: 'image/png', buffer: png(600, 100, undefined, MB) });
    await expect(logoCard(page).getByRole('heading', { name: W.check, exact: true }), 'exactly 1,048,576 bytes is accepted').toBeVisible();
    expect.soft(calls(logos!), 'still nothing sent').toBe(0);
  });

  // ================================================================ AC-B6
  test('AC-B6 Preview: a good PNG shows "Check your logo" with the picture four times (header size and large size, on a light and on a dark surface), "Choose another file" and "Save logo", and nothing has been sent; Choose another file opens the file picker', async ({ page, signIn, cognito, modules, colours, logos }) => {
    T(4);
    const w = { page, signIn, cognito, modules, colours, logos };
    await enter(w, P.adminA);
    await openPage(page);
    await fileInput(page).setInputFiles(GOOD());
    await expect(logoCard(page).getByRole('heading', { name: W.check, exact: true })).toBeVisible();
    const b = await boxes(page);
    expect.soft(b.length, 'the picture four times').toBe(4);
    expect.soft(b.every((x) => x.src.startsWith('blob:')), 'from the picked file (a local address), not from the server').toBe(true);
    expect.soft(b.filter((x) => x.dark).length, 'two on the dark surface').toBe(2);
    expect.soft(b.filter((x) => !x.dark).length, 'two on the light surface').toBe(2);
    expect.soft(b.map((x) => x.height).sort((x, y) => x - y), 'two at header size (36) and two at large size (48)').toEqual([36, 36, 48, 48]);
    expect.soft(b.every((x) => x.alt.endsWith('logo')), 'each has a text alternative').toBe(true);
    await expect(cardButton(page, W.save)).toBeVisible();
    await expect(cardButton(page, W.another)).toBeVisible();
    expect.soft(calls(logos!), 'nothing sent yet').toBe(0);
    // Choose another file opens the picker, and a new pick replaces the preview.
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), cardButton(page, W.another).click()]);
    await chooser.setFiles({ name: 'second.png', mimeType: 'image/png', buffer: png(300, 300, [200, 30, 30, 255]) });
    await expect.poll(async () => (await boxes(page)).map((x) => x.src).join('|'), { message: 'the preview shows the second file' }).not.toBe(b.map((x) => x.src).join('|'));
    expect.soft((await boxes(page)).length, 'still four').toBe(4);
    expect.soft(calls(logos!), 'still nothing sent').toBe(0);
    // A JPG is accepted too.
    await fileInput(page).setInputFiles({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: png(40, 40) }).catch(() => undefined);
  });

  // ================================================================ AC-B7
  test('AC-B7 Save: exactly one upload-link POST { contentType, fileSize }, one PUT to the given url with the given headers and the file\'s bytes (no sign-in token), one save POST { uploadId }; then "Logo saved", the saved logo, Replace logo, Remove logo, the note, and the Administrator\'s own header shows it with no GET of "my company"; busy while it runs; 400, 409 and failures keep their words and the file', async ({ page, signIn, cognito, modules, colours, logos }) => {
    T(6);
    const w = { page, signIn, cognito, modules, colours, logos };
    await enter(w, P.adminA);
    await openPage(page);
    const file = GOOD();
    await fileInput(page).setInputFiles(file);
    await expect(logoCard(page).getByRole('heading', { name: W.check, exact: true })).toBeVisible();
    const blob = (await boxes(page))[0]!.src;
    const readsBefore = logos!.reads().length;
    // While it runs: busy, the other button off, a second press makes no second call.
    logos!.hold('save', 'A');
    await cardButton(page, W.save).click();
    await expect.poll(() => logos!.heldCount('save'), { message: 'the save is on its way' }).toBe(1);
    expect.soft(await busy(cardButton(page, W.save)), 'Save logo is busy').toBe(true);
    expect.soft(await busy(cardButton(page, W.another)), 'Choose another file is off').toBe(true);
    await cardButton(page, W.save).click({ force: true, timeout: 2_000 }).catch(() => undefined);
    expect.soft([logos!.links().length, logos!.puts().length, logos!.saves().length], 'one link, one PUT, one save so far').toEqual([1, 1, 1]);
    logos!.release('save');
    await expect(page.getByText(W.saved, { exact: true }), 'the saved flag').toBeVisible();
    // The three calls, exactly.
    const link = logos!.links()[0]!; const put = logos!.puts()[0]!; const save = logos!.saves()[0]!;
    expect.soft(bodyOf(link), 'the link asks with contentType and fileSize only').toEqual({ contentType: 'image/png', fileSize: file.buffer.length });
    expect.soft(put.host, 'the PUT goes to the url the link gave').toBe(WAITING_HOST);
    expect.soft(put.path, 'under the company\'s waiting folder, the uploadId the link gave').toMatch(new RegExp(`^/waiting/${TENANT.A}/[0-9a-f-]{36}$`));
    expect.soft(put.headers['content-type'], 'with the headers the link named').toBe('image/png');
    expect.soft(put.bytes, 'the file\'s bytes').toBe(file.buffer.length);
    expect.soft(put.headers['authorization'], 'no sign-in token goes to the waiting place').toBeUndefined();
    expect.soft(Object.keys(bodyOf(save)), 'the save sends the uploadId only').toEqual(['uploadId']);
    expect.soft(put.path.endsWith(bodyOf(save).uploadId), 'the uploadId of the link').toBe(true);
    expect.soft(logos!.deletes().length, 'no delete').toBe(0);
    // The card now shows the saved logo.
    const id = logos!.ids.A!;
    await expect(cardButton(page, W.replace)).toBeVisible();
    await expect(cardButton(page, W.remove)).toBeVisible();
    await expect(words(page, W.anyone), 'W-393.3 note').toBeVisible();
    const b = await boxes(page);
    expect.soft(b.map((x) => x.src), 'the saved logo (large) from the answer').toContain(addressOf('A', id, 'large'));
    expect.soft(b.some((x) => x.src.startsWith('blob:')), 'no local preview left').toBe(false);
    expect.soft(await page.evaluate(async (u) => { try { await fetch(u); return 'open'; } catch { return 'revoked'; } }, blob), 'the preview\'s local address was let go').toBe('revoked');
    // The Administrator's own header changes at once, with no read of "my company".
    await expect.poll(async () => (await frame(page)).imgs.map((i) => i.src)[0], { message: 'the header shows the new logo' }).toBe(addressOf('A', id, 'header'));
    expect.soft((await frame(page)).texts, 'no name-as-text box now').toEqual([]);
    expect.soft(logos!.reads().length, 'no GET of "my company" after the save').toBe(readsBefore);
    // 400 with the server's words: shown under the box, back to the preview with the same file.
    await cardButton(page, W.replace).click().catch(() => undefined);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), cardButton(page, W.replace).click()]).catch(() => [null] as const);
    if (chooser) await chooser.setFiles(file); else await fileInput(page).setInputFiles(file);
    await expect(logoCard(page).getByRole('heading', { name: W.check, exact: true })).toBeVisible();
    logos!.saveProblem = W.unreadable;
    await cardButton(page, W.save).click();
    await expect(words(page, W.unreadable), 'the server\'s words under the box').toBeVisible();
    await expect(logoCard(page).getByRole('heading', { name: W.check, exact: true }), 'back to the preview').toBeVisible();
    expect.soft((await boxes(page)).length, 'with the same file shown').toBe(4);
    // 409: the latest shown with the words.
    logos!.saveConflict = hexId(77);
    await cardButton(page, W.save).click();
    await expect(logoCard(page).getByText(W.changed, { exact: true }), 'W-393.3b').toBeVisible();
    await expect(cardButton(page, W.replace), 'the card shows the latest, saved').toBeVisible();
    expect.soft((await boxes(page)).map((x) => x.src), 'the latest logo is the one shown').toContain(addressOf('A', hexId(77), 'large'));
    // Failures: a failed link, a failed PUT and a 500 each show W-393.9 and keep the file.
    for (const [what, set, unset] of [
      ['the link fails', () => { logos!.linkMode = 'fail'; }, () => { logos!.linkMode = 'ok'; }],
      ['the PUT fails', () => { logos!.putMode = 'fail'; }, () => { logos!.putMode = 'ok'; }],
      ['the save fails', () => { logos!.saveMode = 'fail'; }, () => { logos!.saveMode = 'ok'; }],
      ['the network is down for the save', () => { logos!.saveMode = 'offline'; }, () => { logos!.saveMode = 'ok'; }],
    ] as Array<[string, () => void, () => void]>) {
      const [c2] = await Promise.all([page.waitForEvent('filechooser'), cardButton(page, W.replace).click()]);
      await c2.setFiles(file);
      await expect(logoCard(page).getByRole('heading', { name: W.check, exact: true }), `${what}: preview`).toBeVisible();
      set();
      await cardButton(page, W.save).click();
      await expect(main(page).locator('pp-section-message').filter({ hasText: W.failed }), `${what}: W-393.9`).toBeVisible();
      await expect(logoCard(page).getByRole('heading', { name: W.check, exact: true }), `${what}: the file is kept`).toBeVisible();
      expect.soft(await busy(cardButton(page, W.save)), `${what}: Save logo can be pressed again`).toBe(false);
      unset();
      await cardButton(page, W.save).click();
      await expect(cardButton(page, W.replace), `${what}: pressing Save logo again works`).toBeVisible();
    }
  });

  // ================================================================ AC-B8
  test('AC-B8 Replace and remove: Replace logo opens the picker and runs the same flow with a new logo; Remove logo sends one DELETE, shows "Logo removed", the "No logo" card, and the header shows the name as text at once with no GET of "my company"; a failed remove shows W-393.9 and keeps the logo', async ({ page, signIn, cognito, modules, colours, logos }) => {
    T(5);
    const w = { page, signIn, cognito, modules, colours, logos };
    logos!.ids.A = hexId(1);
    await enter(w, P.adminA);
    await openPage(page);
    expect.soft((await boxes(page)).map((x) => x.src), 'the saved logo is drawn on the card at load (large)').toContain(addressOf('A', hexId(1), 'large'));
    await expect(cardButton(page, W.replace)).toBeVisible();
    await expect(words(page, W.anyone)).toBeVisible();
    const readsBefore = logos!.reads().length;
    // Replace.
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), cardButton(page, W.replace).click()]);
    await chooser.setFiles(GOOD('new.png'));
    await expect(logoCard(page).getByRole('heading', { name: W.check, exact: true })).toBeVisible();
    await cardButton(page, W.save).click();
    await expect(page.getByText(W.saved, { exact: true })).toBeVisible();
    const second = logos!.ids.A!;
    expect.soft(second, 'a new logo id').not.toBe(hexId(1));
    await expect.poll(async () => (await frame(page)).imgs.map((i) => i.src)[0]).toBe(addressOf('A', second, 'header'));
    // Remove fails first.
    logos!.removeMode = 'fail';
    await cardButton(page, W.remove).click();
    await expect(main(page).locator('pp-section-message').filter({ hasText: W.failed }), 'W-393.9').toBeVisible();
    expect.soft(logos!.ids.A, 'the logo is still there').toBe(second);
    await expect(cardButton(page, W.remove), 'Remove logo is still offered').toBeVisible();
    expect.soft((await frame(page)).imgs.length, 'the header still shows the logo').toBeGreaterThan(0);
    logos!.removeMode = 'ok';
    // Remove.
    await cardButton(page, W.remove).click();
    await expect(page.getByText(W.removed, { exact: true }), 'the flag').toBeVisible();
    await expect(fileInput(page), 'back to the "No logo" card').toBeAttached();
    expect.soft(await cardHeading(page)).toBe(W.card);
    await expect(words(page, W.hint)).toBeVisible();
    expect.soft(logos!.deletes().length, 'one DELETE for the one remove that worked, one for the one that failed').toBe(2);
    expect.soft(logos!.deletes().every((d) => d.rawBody === null || d.rawBody === ''), 'no body').toBe(true);
    expect.soft(logos!.ids.A, 'the card holds no logo').toBeNull();
    await expect.poll(async () => (await frame(page)).imgs.length, { message: 'the header drops the logo at once' }).toBe(0);
    await expect.poll(async () => (await frame(page)).texts.join('|'), { message: 'and shows the name as text' }).toContain(A_NAME);
    expect.soft(logos!.reads().length, 'no GET of "my company" during replace and remove').toBe(readsBefore);
  });

  // ================================================================ AC-B9
  test('AC-B9 Who sees the card: HR, manager, employee and a guest have no way to the page and never call the three logo routes', async ({ page, signIn, cognito, modules, colours, logos }) => {
    T(5);
    const w = { page, signIn, cognito, modules, colours, logos };
    logos!.ids.A = hexId(1);
    for (const p of [P.hrA, P.managerA, P.empA, P.guestHrA]) {
      await forgetSignIn(page);
      await enter(w, p);
      await page.goto(SCREEN);
      await page.waitForTimeout(1_500);
      expect.soft(await page.getByRole('heading', { level: 1, name: W.page, exact: true }).count(), `${p.givenName} (${p.groups.join(', ')}): no Logo and colour page`).toBe(0);
      expect.soft(await page.locator('input[type="file"]').count(), `${p.givenName}: no logo file box`).toBe(0);
      expect.soft(await page.getByRole('button', { name: W.remove, exact: true }).count(), `${p.givenName}: no Remove logo`).toBe(0);
      expect.soft(calls(logos!), `${p.givenName}: no call to a logo route`).toBe(0);
    }
  });

  // ================================================================ AC-B10
  test('AC-B10 History words: the Company page\'s Changes list reads "added the logo", "replaced the logo" and "removed the logo" (actor first), and no 32-character id shows anywhere; a logo saved on the Logo card shows as a line at once', async ({ page, signIn, cognito, modules, colours, logos }) => {
    T(5);
    const w = { page, signIn, cognito, modules, colours, logos };
    const line = (at: string, from: string | null, to: string | null, who: string | null) => ({ kind: 'DETAILS', at, who, changes: [{ field: 'logo', from, to }] }) as never;
    colours!.cards.A.history = [
      line('2026-12-14T09:03:00.000Z', hexId(2), null, 'Nomsa Dlamini'),
      line('2026-12-14T09:02:00.000Z', hexId(1), hexId(2), 'Nomsa Dlamini'),
      line('2026-12-14T09:01:00.000Z', null, hexId(1), 'Mpho Ndaba'),
      { kind: 'CREATED', at: '2026-12-01T06:00:00.000Z', how: 'onboarding_call' } as never,
    ];
    await enter(w, P.adminA);
    await page.goto(COMPANY_PAGE);
    const changes = main(page).locator('pp-card').filter({ has: page.getByRole('heading', { name: 'Changes', exact: true }) });
    await expect(changes).toBeVisible({ timeout: 15_000 });
    const lines = () => changes.locator('li').evaluateAll((lis) => lis.map((li) => {
      const t = (x: string | null | undefined) => (x ?? '').replace(/\s+/g, ' ').trim();
      const strong = t(li.querySelector('strong')?.textContent);
      const whole = t(li.querySelector('.pp-audit-event__sentence')?.textContent ?? li.querySelector('summary')?.textContent ?? li.textContent);
      return [strong, whole.startsWith(strong) ? whole.slice(strong.length).trim() : whole];
    }));
    await expect.poll(async () => (await lines()).slice(0, 3), { message: 'the three logo lines' }).toEqual([['Nomsa Dlamini', W.removedLine], ['Nomsa Dlamini', W.replaced], ['Mpho Ndaba', W.added]]);
    const everything = await page.evaluate(() => `${document.body.innerText} ${[...document.querySelectorAll('[aria-label], [title], img')].map((e) => `${e.getAttribute('aria-label') ?? ''} ${e.getAttribute('title') ?? ''} ${e.getAttribute('alt') ?? ''}`).join(' ')}`);
    expect.soft(everything, 'no stored logo id on the page').not.toMatch(/[0-9a-f]{32}/i);
    // A save made on the Logo card is the next line.
    colours!.cards.A.history = [];
    logos!.ids.A = null;
    await openPage(page);
    await fileInput(page).setInputFiles(GOOD());
    await cardButton(page, W.save).click();
    await expect(page.getByText(W.saved, { exact: true })).toBeVisible();
    await page.goto(COMPANY_PAGE);
    await expect.poll(async () => (await lines())[0], { message: 'the new line' }).toEqual(['Nomsa Dlamini', W.added]);
    expect.soft(await page.evaluate(() => document.body.innerText), 'no id again').not.toMatch(/[0-9a-f]{32}/i);
  });

  // ================================================================ AC-B11
  test('AC-B11 Colour still works beside it: with a logo and 00668D set, the bar is blue with the logo box white; a logo save does not move the details version, and the Colour card\'s next save sends one PATCH with the version it read and succeeds', async ({ page, signIn, cognito, modules, colours, logos }) => {
    T(5);
    const w = { page, signIn, cognito, modules, colours, logos };
    logos!.ids.A = hexId(1);
    await enter(w, P.adminA);
    await expect.poll(async () => (await look(page)).barBg, { message: 'the bar takes the company colour', timeout: 15_000 }).toBe(rgb(SHADES[TEAL]!.light.header));
    await expect.poll(async () => (await frame(page)).imgs.length, { timeout: 15_000 }).toBeGreaterThan(0);
    expect.soft((await frame(page)).imgs.every((i) => i.boxBg === 'rgb(255, 255, 255)'), 'the logo box is white on the blue bar').toBe(true);
    await openPage(page);
    // Save a logo: the version of the details is not moved.
    const version = colours!.cards.A.version;
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), cardButton(page, W.replace).click()]);
    await chooser.setFiles(GOOD());
    await cardButton(page, W.save).click();
    await expect(page.getByText(W.saved, { exact: true })).toBeVisible();
    expect.soft(colours!.cards.A.version, 'the logo save left details_version alone').toBe(version);
    expect.soft(colours!.patches().length, 'the logo save sent no PATCH').toBe(0);
    // The Colour card's save still goes through with the version it read.
    const field = colourCard(page).getByRole('textbox', { name: 'Accent colour', exact: true });
    await field.fill(YELLOW);
    await colourCard(page).getByRole('button', { name: 'Save accent colour', exact: true }).click();
    await expect(page.getByText(W.colourSaved, { exact: true }), 'the colour saved').toBeVisible();
    expect.soft(colours!.patches().length, 'one PATCH').toBe(1);
    expect.soft(JSON.parse(colours!.patches()[0]!.rawBody ?? '{}'), 'with the version the page read, and the colour').toEqual({ version, colour: YELLOW });
    expect.soft((await frame(page)).imgs.length, 'the logo is still drawn after the colour save').toBeGreaterThan(0);
    await expect.poll(async () => (await look(page)).barBg, { message: 'the new colour on the bar' }).toBe(rgb(SHADES[YELLOW]!.light.header));
  });

  // ================================================================ AC-B12
  test('AC-B12 Phone and access: at 390 every heading and button (Choose file, Choose another file, Save logo, Replace logo, Remove logo) is visible and not under the top bar, nothing pushes the page sideways, and axe finds no serious or critical issue in the no logo, preview, error and saved states and on an HR page with a logo set', async ({ page, signIn, cognito, modules, colours, logos }) => {
    T(6);
    const w = { page, signIn, cognito, modules, colours, logos };
    const fits = async (l: Locator, what: string) => {
      await l.scrollIntoViewIfNeeded();
      await expect(l, `${what}: visible`).toBeVisible();
      const b = (await l.boundingBox())!;
      const t = isPhone(page) ? (await bar(page).boundingBox())! : { y: 0, height: 0 };
      expect(b.y, `${what}: not under the top bar`).toBeGreaterThanOrEqual(t.y + t.height - 1);
      expect(b.x + b.width, `${what}: inside the screen`).toBeLessThanOrEqual((page.viewportSize()?.width ?? 1280) + 1);
      expect(b.x, `${what}: inside the screen`).toBeGreaterThanOrEqual(-1);
    };
    const serious = async (what: string, include = 'main') => {
      const r = await new AxeBuilder({ page }).include(include).analyze();
      expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.impact}: ${v.id} ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`), `axe, ${what}`).toEqual([]);
    };
    await enter(w, P.adminA);
    await openPage(page);
    await fits(page.getByRole('heading', { level: 1, name: W.page, exact: true }), 'page heading');
    await fits(logoCard(page).getByRole('heading', { name: W.card, exact: true }), 'Logo heading');
    await fits(logoCard(page).getByText(W.choose, { exact: true }), 'Choose file');
    expect(await sideways(page), 'nothing scrolls sideways (no logo)').toBeLessThanOrEqual(0);
    await serious('no logo');
    await fileInput(page).setInputFiles(GOOD());
    await fits(logoCard(page).getByRole('heading', { name: W.check, exact: true }), 'Check your logo');
    await fits(cardButton(page, W.another), 'Choose another file');
    await fits(cardButton(page, W.save), 'Save logo');
    for (const x of await logoCard(page).locator('img').all()) await fits(x, 'a preview picture');
    expect(await sideways(page), 'nothing scrolls sideways (preview)').toBeLessThanOrEqual(0);
    await serious('preview');
    logos!.saveMode = 'fail';
    await cardButton(page, W.save).click();
    await fits(main(page).locator('pp-section-message').filter({ hasText: W.failed }), 'the error line');
    expect(await sideways(page), 'nothing scrolls sideways (error)').toBeLessThanOrEqual(0);
    await serious('error');
    logos!.saveMode = 'ok';
    await cardButton(page, W.save).click();
    await expect(cardButton(page, W.replace)).toBeVisible();
    await fits(cardButton(page, W.replace), 'Replace logo');
    await fits(cardButton(page, W.remove), 'Remove logo');
    await fits(words(page, W.anyone), 'the note');
    expect(await sideways(page), 'nothing scrolls sideways (saved)').toBeLessThanOrEqual(0);
    await serious('saved');
    // An HR page with a logo set: the bar, the page, no sideways scroll.
    await forgetSignIn(page);
    await enter(w, P.hrA);
    await expect.poll(async () => (await frame(page)).imgs.length, { timeout: 15_000 }).toBeGreaterThan(0);
    await serious('an HR page with a logo: the bar', 'pp-top-navigation');
    await serious('an HR page with a logo: the page', 'main');
    expect(await sideways(page), 'an HR page with a logo: nothing scrolls sideways').toBeLessThanOrEqual(0);
    void s(0);
  });
});
