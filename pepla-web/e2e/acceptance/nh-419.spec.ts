import type { Page } from '@playwright/test';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { FAKE, ON_DEV, expect, expectNoSession, test as base, type Login, type SignInPage } from './support/fixtures';
import { ModulesFake } from './support/mod-02/modules-fake';
import { PeopleFake } from './support/nh-369/people-fake';
import { PauseFake, refreshes } from './support/nh-395-page/world';
import { cognitoKeys, signOutHere } from './support/nh-412/world';
import { ApiLog, CognitoLog, goInApp, staleSession } from './support/nh-416/world';
import { onPeoplePage, pressExport, startSignOut } from './support/nh-419/world';

/**
 * NH-419 (MT-09 sign-out leftover), lock nh-419: a call the page makes while A is signing out must not bring A back once the
 * keys are cleared. Spec: onboarding-cards/specs/NH-419.md (draft 2; spec check round 1 NH-419-spec-check.md, round 2
 * NH-419-spec-check-r2.md PASS). Parent: NH-416 security review F-1. Card notes: cards/nh-419.md.
 *
 * Every test opens the app at 1280 and 390 against stand-ins, as nh-416: the Cognito stand-in (support/cognito-fake.ts, locked,
 * unchanged; its own hold() and failNext()), "my company" (NH-395 step B world), the modules stand-in (MOD-02), the People list
 * and export stand-in (NH-369), and the NH-416 world (whose token each API call carried, what Cognito answered, the clock moved
 * past the hour, a move inside the app). support/nh-419/world.ts gives the two button presses.
 *
 * The race (T-419.1 to T-419.3): A is on the People page and A's saved sign-in has passed its hour. A presses Sign out; the
 * sign-out's own renewal is held (the first hold). While it is held, A presses Export on the same page; that click reads the
 * saved sign-in, which starts a second renewal, also held (the second hold, set only after the first renewal has come in). Then
 * the answers are let go in an order the test chooses. Calls made while sign-out waits may carry A's token with or without the
 * fix (spec D-419.5), so no test counts calls from before the mark taken once sign-out has finished.
 * No dev test (spec: the race needs held Cognito answers, which only the stand-in can give). Nothing here calls AWS, Bedrock or
 * any paid AI.
 */
type Fixtures = { pause: PauseFake | null; modules: ModulesFake | null; people: PeopleFake | null; api: ApiLog; answers: CognitoLog };
const test = base.extend<Fixtures>({
  modules: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
  people: [async ({ context }, use) => { if (ON_DEV) return use(null); const f = new PeopleFake(); await f.install(context); await use(f); }, { auto: true }],
  pause: [async ({ page, cognito }, use) => { if (ON_DEV) return use(null); const f = new PauseFake((e) => cognito!.subOf(e)); f.answers.A.paused = false; await f.install(page); await use(f); }, { auto: true }],
  api: [async ({ page }, use) => { const l = new ApiLog(); l.track(page); await use(l); }, { auto: true }],
  answers: [async ({ page }, use) => { const l = new CognitoLog(); l.track(page); await use(l); }, { auto: true }],
});
test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins (no dev test on this card).'));
test.use({ actionTimeout: 15_000 });

// ---------------------------------------------------------------- the person (test data, cards/nh-419.md T-419.7)
const PASSWORD = 'winter-protea-2026';
type Who = FakeAccount & { lands: RegExp };
/** Person A: the fixtures' HR, company A. */
const A: Who = { ...FAKE.hr, lands: /\/hr$/ };
const login = (w: Who): Login => ({ email: w.email, password: PASSWORD, givenName: w.givenName });
/** Cognito's refusal of a renewal whose refresh token is no longer good (test data: the type is what matters). */
const REFUSED = { type: 'NotAuthorizedException', message: 'Refresh Token has been revoked' };
/** "Wait for the late answer" (T-419.5): the app gives no sign when nothing changes. */
const LATE = 2_500;

type S = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; pause: PauseFake | null; modules: ModulesFake | null; people: PeopleFake | null; api: ApiLog; answers: CognitoLog };

const subOfA = (s: S) => s.cognito!.subOf(A.email)!;
const ownName = (page: Page) => page.getByRole('button', { name: `Your account, ${A.givenName} ${A.familyName}`, exact: true });

/** A signs in on a tab whose clock the test drives, and is on the People page (fresh sign-in, no renewal yet). */
async function signedInOnPeople(s: S): Promise<void> {
  s.cognito!.addAccount(A);
  s.pause!.assign(A.email, 'A');
  s.modules!.assign(A.email, 'A');
  await s.signIn.open();
  await s.signIn.signInAs(login(A));
  await expect(s.page, 'A is in').toHaveURL(A.lands, { timeout: 20_000 });
  await expect(ownName(s.page), 'A\'s name in the account menu').toHaveCount(1, { timeout: 15_000 });
  await goInApp(s.page, '/hr/people');
  await onPeoplePage(s.page);
  await s.page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
}

/**
 * The race, up to the two held renewals. A is on the People page with a sign-in past its hour, presses Sign out (the sign-out's own
 * renewal is held: first hold), then presses Export (the click's renewal is held: second hold). The Cognito log is read at each
 * step, so nothing else can have taken a hold (T-419.1). Returns the two releases.
 */
async function raceHeld(s: S): Promise<{ releaseSignOut: () => void; releaseExport: () => void }> {
  await s.page.clock.install();
  await signedInOnPeople(s);
  expect(refreshes(s.cognito!), 'no renewal while A\'s sign-in is fresh').toBe(0);
  await staleSession(s.page);
  const releaseSignOut = s.cognito!.hold('InitiateAuth');
  await startSignOut(s.page);
  await expect.poll(() => refreshes(s.cognito!), { message: 'the sign-out reads the session and asks for a renewal (held back): the first renewal', timeout: 15_000 }).toBe(1);
  await s.page.waitForTimeout(500);
  expect(refreshes(s.cognito!), 'nothing else asked for a renewal: the held one is the sign-out\'s own').toBe(1);
  await expect(s.page, 'A\'s page stays on screen while sign-out waits').toHaveURL(/\/hr\/people(\?.*)?$/);
  const exportsBefore = s.people!.exportCalls().length;
  const releaseExport = s.cognito!.hold('InitiateAuth');
  await pressExport(s.page);
  await expect.poll(() => refreshes(s.cognito!), { message: 'the Export click reads the session and asks for a second renewal (held back)', timeout: 15_000 }).toBe(2);
  expect(s.people!.exportCalls().length, 'the Export call itself waits for its renewal').toBe(exportsBefore);
  return { releaseSignOut, releaseExport };
}

/** Sign-out has finished: the sign-in page, and nothing of Cognito's kept. */
async function signedOutNow(s: S, when: string): Promise<void> {
  await expect(s.page, `${when}: signed out, the sign-in page`).toHaveURL(/\/sign-in(\?.*)?$/, { timeout: 15_000 });
  await nothingKept(s, when);
}
/** Nothing of Cognito's is kept: no token key, no "last signed-in person" key, no token anywhere. */
async function nothingKept(s: S, when: string): Promise<void> {
  const keys = await cognitoKeys(s.page);
  expect(keys.tokens, `${when}: no Cognito token key`).toEqual([]);
  expect(keys.last, `${when}: no "last signed-in person" key`).toEqual([]);
  await expectNoSession(s.page);
}
/** After a reload: the sign-in page, and /hr sends there too. */
async function signedOutAfterReload(s: S, when: string): Promise<void> {
  await s.page.reload();
  await expect(s.signIn.email, `${when}: after a reload, the sign-in page`).toBeVisible({ timeout: 15_000 });
  await s.page.goto('/hr');
  await expect(s.page, `${when}: nobody is signed in, /hr goes to the sign-in page`).toHaveURL(/\/sign-in(\?.*)?$/, { timeout: 15_000 });
}
/** No API call made since `mark` carries A's token (T-419.4). */
function noCallCarriesA(s: S, mark: number, when: string): void {
  const sub = subOfA(s);
  const carried = s.api.since(mark).filter((c) => c.sub === sub).map((c) => `${c.method} ${c.path}`);
  expect(carried, `${when}: no call to our APIs carries ${A.givenName}'s token`).toEqual([]);
}

test.describe('NH-419: a call made while A signs out (1280 and 390)', () => {
  test('AC-1 A (stale sign-in, on People) presses Sign out, then Export while sign-out waits; sign-out finishes first, then Export\'s renewal answers: no Cognito token key and no "last signed-in person" key are left, a reload shows the sign-in page, and no call made after sign-out finished carries A\'s token', async ({ page, signIn, cognito, pause, modules, people, api, answers }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules, people, api, answers };
    const { releaseSignOut, releaseExport } = await raceHeld(s);
    releaseSignOut();
    await signedOutNow(s, 'sign-out finished');
    // The mark: sign-out has finished, taken BEFORE the click's renewal is let go (T-419.4).
    const mark = api.mark();
    const late = answers.mark();
    releaseExport();
    await page.waitForTimeout(LATE);
    await answers.settled();
    expect(answers.renewalsSince(late).map((a) => a.status), 'the click\'s renewal answered after sign-out finished').toEqual([200]);
    await nothingKept(s, 'after the late answer');
    noCallCarriesA(s, mark, 'after sign-out finished');
    await signedOutAfterReload(s, 'after the late answer');
    await nothingKept(s, 'after a reload');
    noCallCarriesA(s, mark, 'after sign-out finished and a reload');
  });

  test('AC-2 As AC-1, but Export\'s renewal answers first, while sign-out still waits, then the sign-out\'s own: nothing is kept and a reload shows the sign-in page (green by design)', async ({ page, signIn, cognito, pause, modules, people, api, answers }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules, people, api, answers };
    const { releaseSignOut, releaseExport } = await raceHeld(s);
    const early = answers.mark();
    releaseExport();
    await expect.poll(() => answers.renewalsSince(early).length, { message: 'the click\'s renewal answered while sign-out still waits', timeout: 15_000 }).toBe(1);
    await page.waitForTimeout(LATE);
    expect(answers.renewalsSince(early).map((a) => a.status), 'the click\'s renewal answered').toEqual([200]);
    await expect(page, 'sign-out is still waiting on its own renewal').toHaveURL(/\/hr\/people(\?.*)?$/);
    releaseSignOut();
    await signedOutNow(s, 'sign-out finished');
    await page.waitForTimeout(LATE);
    await nothingKept(s, 'after both renewals answered');
    await signedOutAfterReload(s, 'after both renewals answered');
    await nothingKept(s, 'after a reload');
  });

  test('AC-3 As AC-1, but Cognito refuses Export\'s late renewal once (the sign-in library then tries again and is answered): the held renewal is the one refused, nothing is kept and a reload shows the sign-in page', async ({ page, signIn, cognito, pause, modules, people, api, answers }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules, people, api, answers };
    const { releaseSignOut, releaseExport } = await raceHeld(s);
    releaseSignOut();
    await signedOutNow(s, 'sign-out finished');
    const mark = api.mark();
    // Spec check M-1 (as NH-416): the refusal is scripted only now, right before the release, so it is the held renewal that takes it.
    // The sign-in library tries a refused renewal again after a short wait (about 200 ms; its own retry) and the stand-in refuses once, so
    // the second try is answered 200: a late answer that comes after a first refusal (T-419.8). Nothing here counts or pins the retry.
    const before = answers.mark();
    cognito!.failNext('InitiateAuth', REFUSED);
    releaseExport();
    await page.waitForTimeout(LATE);
    expect(answers.refusedSince(before).length, 'exactly one InitiateAuth answer was refused after the release').toBe(1);
    expect(answers.renewalsSince(before)[0]?.status, 'and it was the held renewal: the first renewal answered after the release').toBe(400);
    await nothingKept(s, 'after the refusal');
    noCallCarriesA(s, mark, 'after sign-out finished');
    await signedOutAfterReload(s, 'after the refusal');
    await nothingKept(s, 'after a reload');
  });

  test('AC-4 A plain sign-out with a fresh sign-in leaves nothing kept; and a stale sign-in that renews on an ordinary Export with nobody signing out goes on: the call carries A\'s new token, A\'s keys stay, and after a reload A is still signed in (green by design)', async ({ page, signIn, cognito, pause, modules, people, api, answers }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules, people, api, answers };
    await page.clock.install();
    // (a) fresh sign-in, no other call during the wait.
    await signedInOnPeople(s);
    expect(refreshes(cognito!), '(a) no renewal while A\'s sign-in is fresh').toBe(0);
    await signOutHere(page);
    await page.waitForTimeout(LATE);
    await nothingKept(s, '(a) after a plain sign-out');
    await signedOutAfterReload(s, '(a) after a plain sign-out');
    await nothingKept(s, '(a) after a reload');
    // (b) a stale sign-in renews on an ordinary read; nobody signs out.
    await signedInOnPeople(s);
    await staleSession(page);
    const before = answers.mark();
    const exportsBefore = people!.exportCalls().length;
    const mark = api.mark();
    await pressExport(page);
    await expect.poll(() => people!.exportCalls().length, { message: '(b) the Export call went out after the renewal', timeout: 15_000 }).toBe(exportsBefore + 1);
    await answers.settled();
    const renewed = answers.renewalsSince(before);
    expect(renewed.map((a) => a.status), '(b) the read\'s renewal answered').toEqual([200]);
    const out = api.since(mark).filter((c) => /\/v1\/people\/export$/.test(c.path));
    expect(out.map((c) => c.sub), '(b) the Export call carries A\'s token').toEqual([subOfA(s)]);
    expect(out.map((c) => c.token === renewed[0]!.idToken), '(b) and it is the new token the renewal handed out').toEqual([true]);
    await page.waitForTimeout(LATE);
    const keys = await cognitoKeys(page);
    expect(keys.last, '(b) the "last signed-in person" key names A').toEqual([subOfA(s)]);
    expect(keys.tokens.filter((t) => t.user === subOfA(s)).map((t) => t.kind).sort(), '(b) A\'s token keys are kept').toEqual(['accessToken', 'idToken', 'refreshToken']);
    await page.reload();
    await expect(page, '(b) still signed in after a reload').toHaveURL(/\/hr\/people$/, { timeout: 20_000 });
    await expect(ownName(page), '(b) their own name').toHaveCount(1, { timeout: 15_000 });
  });
});
