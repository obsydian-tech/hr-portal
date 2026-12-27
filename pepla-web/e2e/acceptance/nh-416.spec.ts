import type { Page } from '@playwright/test';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { FAKE, ON_DEV, expect, expectNoSession, test as base, type Login, type SignInPage } from './support/fixtures';
import { ModulesFake } from './support/mod-02/modules-fake';
import { PeopleFake } from './support/nh-369/people-fake';
import { PauseFake, refreshes } from './support/nh-395-page/world';
import { cognitoKeys, signOutHere } from './support/nh-412/world';
import { ApiLog, CognitoLog, goInApp, holdModulesOf, staleSession } from './support/nh-416/world';

/**
 * NH-416 (MT-09 sign-out follow-up), lock nh-416: a late sign-in renewal must not bring back a signed-out person, hand the next
 * person the first person's token, or leave a manager's keys behind.
 * Spec: onboarding-cards/specs/NH-416.md (draft 2; spec check passed round 2: NH-416-spec-check.md M-1, M-2, S-1 to S-5, and
 * NH-416-spec-check-r2.md). Parent: NH-412 security review F-1 and O-1. Card notes: cards/nh-416.md.
 *
 * Every test opens the app at 1280 and 390 against stand-ins: the Cognito stand-in (support/cognito-fake.ts, locked, unchanged;
 * its own hold() and failNext()), "my company" from the NH-395 step B world (a name per company, nobody paused), the modules
 * stand-in (MOD-02, `answers.B` set inside the test), the People list stand-in (NH-369), and support/nh-416/world.ts (whose token
 * each API call carried, what Cognito answered, the clock moved past the hour, a move inside the app, the first modules call of one
 * person held). The NH-412 world gives the storage keys and the account menu's Sign out.
 *
 * How a renewal is held (T-416.1 to T-416.3): the page's clock is installed before the first load; once A's page is up the clock
 * jumps 61 minutes, so A's saved sign-in has passed its hour; then a move inside the app to the People page reads the session,
 * which renews it, and the stand-in holds that renewal (the read path: never the NH-395 refresh path, A's company is not paused).
 * A's sign-out renews again (not held) before it ends the session; that is today's behaviour and the spec's D-416.4.
 * No words are new: the only words checked are the sign-in page's "noAccess" message, as today (ONB-23, NH-301).
 * No dev test (spec: the race needs a held Cognito answer, which only the stand-in can give). Nothing here calls AWS, Bedrock or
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

// ---------------------------------------------------------------- the people (test data, cards/nh-416.md T-416.7)
const PASSWORD = 'winter-protea-2026';
type Who = FakeAccount & { lands: RegExp };
const P = {
  /** Person A: the fixtures' HR, company A. */
  hrA: { ...FAKE.hr, lands: /\/hr$/ } as Who,
  /** Person B, HR of company B. */
  hrB: { email: 'lindiwe.zulu@umoya-water.co.za', givenName: 'Lindiwe', familyName: 'Zulu', groups: ['hr_staff'], lands: /\/hr$/ } as Who,
  /** Person B, a manager only (only the `manager` group), company B. */
  managerB: { email: 'sipho.mahlangu@umoya-water.co.za', givenName: 'Sipho', familyName: 'Mahlangu', groups: ['manager'], lands: /\/hire\/mine(\?.*)?$/ } as Who,
  /** Person B with no page of their own (only the `guest` group), company B: the sign-in that is still refused (child lock nh-416.1). */
  guestB: { email: 'ayanda.nene@umoya-water.co.za', givenName: 'Ayanda', familyName: 'Nene', groups: ['guest'], lands: /\/sign-in(\?.*)?$/ } as Who,
};
const login = (w: Who): Login => ({ email: w.email, password: PASSWORD, givenName: w.givenName });
const NAME = { A: 'Kestrel Freight (Pty) Ltd', B: 'Umoya Water Co' };
/** The sign-in page's words for an account that may not sign in (auth.messages.ts, as today). */
const NO_ACCESS = "This account can't use Naleko People yet. Ask your HR team.";
/** Cognito's refusal of a renewal whose refresh token is no longer good (test data: the type is what matters). */
const REFUSED = { type: 'NotAuthorizedException', message: 'Refresh Token has been revoked' };
/** "Wait for the late answer" (T-416.6): the app gives no sign when nothing changes. */
const LATE = 2_500;

type S = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; pause: PauseFake | null; modules: ModulesFake | null; api: ApiLog; answers: CognitoLog };

function know(s: S, who: Who, company: 'A' | 'B'): void {
  if (s.cognito!.subOf(who.email) === undefined) s.cognito!.addAccount(who);
  s.pause!.assign(who.email, company);
  s.modules!.assign(who.email, company);
}
const subOf = (s: S, who: Who) => s.cognito!.subOf(who.email)!;
const ownName = (page: Page, who: Who) => page.getByRole('button', { name: `Your account, ${who.givenName} ${who.familyName}`, exact: true });

/**
 * A signs in on a fresh tab whose clock the test drives, the page comes up, A's saved sign-in passes its hour, and A moves to the
 * People page inside the app: that read renews the session and the renewal is held. Returns the release.
 */
async function heldReadRenewal(s: S, a: Who): Promise<() => void> {
  await s.page.clock.install();
  know(s, a, 'A');
  await s.signIn.open();
  await s.signIn.signInAs(login(a));
  await expect(s.page, 'A is in').toHaveURL(a.lands, { timeout: 20_000 });
  await expect(ownName(s.page, a), 'A\'s name in the account menu').toHaveCount(1, { timeout: 15_000 });
  await expect(s.page.locator('main').getByRole('heading').first()).not.toHaveText('', { timeout: 15_000 });
  await s.page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  expect(refreshes(s.cognito!), 'no renewal while A\'s sign-in is fresh').toBe(0);
  await staleSession(s.page);
  const release = s.cognito!.hold('InitiateAuth');
  await goInApp(s.page, '/hr/people');
  await expect.poll(() => refreshes(s.cognito!), { message: 'the move to People reads the session and asks for a renewal (held back)', timeout: 15_000 }).toBeGreaterThan(0);
  // The move also re-reads the company's modules (older than a minute now); that read renews too, not held, and answers as usual.
  await s.page.waitForTimeout(1_000);
  await expect(s.page, 'still the app, no page load').toHaveURL(/\/hr\/people$/);
  return release;
}

/** No API call made since `mark` carries A's token (T-416.4). */
function noCallCarries(s: S, mark: number, who: Who, when: string): void {
  const sub = subOf(s, who);
  const carried = s.api.since(mark).filter((c) => c.sub === sub).map((c) => `${c.method} ${c.path}`);
  expect(carried, `${when}: no call to our APIs carries ${who.givenName}'s token`).toEqual([]);
}
/** Every API call since `mark` that carries a token carries `who`'s, and at least one does (`what` names the call looked for). */
async function nextCallsCarry(s: S, mark: number, who: Who, what: RegExp, when: string): Promise<void> {
  const sub = subOf(s, who);
  await expect.poll(() => s.api.since(mark).filter((c) => what.test(c.path)).length, { message: `${when}: the call to ${what} was made`, timeout: 15_000 }).toBeGreaterThan(0);
  const looked = s.api.since(mark).filter((c) => what.test(c.path));
  expect(looked.map((c) => c.sub), `${when}: ${who.givenName}'s call to ${what} carries ${who.givenName}'s token`).toEqual(looked.map(() => sub));
  const others = s.api.since(mark).filter((c) => c.token !== null && c.sub !== sub).map((c) => `${c.method} ${c.path}`);
  expect(others, `${when}: no call carries anyone else's token`).toEqual([]);
}
/** Storage holds exactly `who`'s three token keys and the "last signed-in person" key names `who`. */
async function onlyKeysOf(s: S, who: Who, others: Who[], when: string): Promise<void> {
  const keys = await cognitoKeys(s.page);
  const sub = subOf(s, who);
  expect(keys.last, `${when}: the "last signed-in person" key names ${who.givenName}`).toEqual([sub]);
  expect(keys.tokens.filter((t) => t.user === sub).map((t) => t.kind).sort(), `${when}: ${who.givenName}'s token keys are kept`).toEqual(['accessToken', 'idToken', 'refreshToken']);
  for (const o of others) expect(keys.tokens.filter((t) => t.user === subOf(s, o)).map((t) => t.kind), `${when}: none of ${o.givenName}'s token keys`).toEqual([]);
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
/** After a reload: `who` on their page, their name, their company, never the other person. */
async function stillSignedInAfterReload(s: S, who: Who, path: RegExp, company: string, not: Who, notCompany: string): Promise<void> {
  await s.page.reload();
  await expect(s.page, `after a reload: still ${who.givenName}'s page`).toHaveURL(path, { timeout: 20_000 });
  await expect(ownName(s.page, who), `after a reload: ${who.givenName}'s name in the account menu`).toHaveCount(1, { timeout: 15_000 });
  await expect(ownName(s.page, not), `after a reload: never ${not.givenName}`).toHaveCount(0);
  await expect(s.page.locator('pp-top-navigation').getByText(company, { exact: true }).first(), `after a reload: ${who.givenName}'s company in the frame`).toBeAttached({ timeout: 15_000 });
  await expect(s.page.getByText(notCompany), `after a reload: never ${not.givenName}'s company`).toHaveCount(0);
}

// ================================================================ AC-1 to AC-3: the read path (O-1)
test.describe('NH-416: a renewal on its way when A signs out (1280 and 390)', () => {
  test('AC-1 A signs out while a renewal of their stale sign-in is held back, nobody signs in, then the renewal answers: no Cognito token key and no "last signed-in person" key are left, a reload shows the sign-in page, and no call made after the sign-out carries A\'s token', async ({ page, signIn, cognito, pause, modules, api, answers }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules, api, answers };
    const release = await heldReadRenewal(s, P.hrA);
    const out = api.mark();
    await signOutHere(page);
    const late = answers.mark();
    release();
    await page.waitForTimeout(LATE);
    expect(answers.renewalsSince(late).map((a) => a.status), 'the held renewal answered').toEqual([200]);
    await nothingKept(s, 'after the late answer');
    noCallCarries(s, out, P.hrA, 'after A\'s sign-out');
    await signedOutAfterReload(s, 'after the late answer');
    await nothingKept(s, 'after a reload');
    noCallCarries(s, out, P.hrA, 'after A\'s sign-out and a reload');
  });

  test('AC-2 A signs out while the renewal is held back, B (another company) signs in on the same tab, then A\'s renewal answers: the "last signed-in person" key names B, only B\'s keys are kept, B\'s next call carries B\'s token, a reload opens B (B\'s name, B\'s company), never A, and no call after A\'s sign-out carries A\'s token', async ({ page, signIn, cognito, pause, modules, api, answers }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules, api, answers };
    know(s, P.hrB, 'B');
    const release = await heldReadRenewal(s, P.hrA);
    const out = api.mark();
    await signOutHere(page);
    await signIn.signInAs(login(P.hrB));
    await expect(page, 'B is in').toHaveURL(P.hrB.lands, { timeout: 20_000 });
    await expect(ownName(page, P.hrB), 'B\'s name in the account menu').toHaveCount(1, { timeout: 15_000 });
    const late = answers.mark();
    release();
    await page.waitForTimeout(LATE);
    expect(answers.renewalsSince(late).map((a) => a.status), 'the held renewal answered').toEqual([200]);
    await onlyKeysOf(s, P.hrB, [P.hrA], 'after A\'s late answer');
    const next = api.mark();
    await goInApp(page, '/hr/people');
    await nextCallsCarry(s, next, P.hrB, /\/v1\/people$/, 'B\'s next call');
    noCallCarries(s, out, P.hrA, 'after A\'s sign-out');
    await stillSignedInAfterReload(s, P.hrB, /\/hr\/people$/, NAME.B, P.hrA, NAME.A);
    await onlyKeysOf(s, P.hrB, [P.hrA], 'after a reload');
    noCallCarries(s, out, P.hrA, 'after A\'s sign-out and a reload');
  });

  test('AC-3 As AC-2, but Cognito refuses A\'s late renewal: the held renewal is the one refused, the "last signed-in person" key still names B, B\'s keys are kept, and after a reload B is still signed in', async ({ page, signIn, cognito, pause, modules, api, answers }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules, api, answers };
    know(s, P.hrB, 'B');
    const release = await heldReadRenewal(s, P.hrA);
    const out = api.mark();
    await signOutHere(page);
    await signIn.signInAs(login(P.hrB));
    await expect(page, 'B is in').toHaveURL(P.hrB.lands, { timeout: 20_000 });
    await expect(ownName(page, P.hrB), 'B\'s name in the account menu').toHaveCount(1, { timeout: 15_000 });
    // Spec check M-1: the refusal is scripted only now, right before the release, so it is the held renewal that takes it.
    const before = answers.mark();
    cognito!.failNext('InitiateAuth', REFUSED);
    release();
    await page.waitForTimeout(LATE);
    expect(answers.refusedSince(before).length, 'exactly one InitiateAuth answer was refused after the release').toBe(1);
    expect(answers.renewalsSince(before)[0]?.status, 'and it was the held renewal: the first renewal answered after the release').toBe(400);
    await onlyKeysOf(s, P.hrB, [P.hrA], 'after A\'s renewal was refused');
    noCallCarries(s, out, P.hrA, 'after A\'s sign-out');
    await stillSignedInAfterReload(s, P.hrB, P.hrB.lands, NAME.B, P.hrA, NAME.A);
    await onlyKeysOf(s, P.hrB, [P.hrA], 'after a reload');
  });
});

// ================================================================ AC-4, AC-5: a manager-only sign-in waits on the modules check (F-1)
test.describe('NH-416: a manager-only person signs in while A\'s renewal is on its way (1280 and 390)', () => {
  test('AC-4 B, a manager only in another company with Recruitment on, signs in after A signed out; A\'s held renewal answers while B\'s modules check waits: B lands on their first page, the "last signed-in person" key names B, none of A\'s keys, B\'s next calls carry B\'s token; B\'s own sign-out then leaves no key and a reload shows the sign-in page', async ({ page, signIn, cognito, pause, modules, api, answers }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules, api, answers };
    know(s, P.managerB, 'B');
    modules!.answers.B = ['onboarding', 'recruitment'];
    const release = await heldReadRenewal(s, P.hrA);
    const out = api.mark();
    await signOutHere(page);
    const check = await holdModulesOf(page, subOf(s, P.managerB));
    await signIn.signInAs(login(P.managerB));
    await expect.poll(check.seen, { message: 'B\'s modules check went out (held)', timeout: 15_000 }).toBe(true);
    const late = answers.mark();
    release();
    await page.waitForTimeout(LATE);
    expect(answers.renewalsSince(late).map((a) => a.status), 'A\'s held renewal answered while B\'s modules check waits').toEqual([200]);
    expect(check.seen() && !page.url().match(P.managerB.lands), 'B is still waiting on the modules check').toBe(true);
    const after = api.mark();
    check.release();
    await expect(page, 'B lands on their first page').toHaveURL(P.managerB.lands, { timeout: 20_000 });
    await expect(ownName(page, P.managerB), 'B\'s name in the account menu').toHaveCount(1, { timeout: 15_000 });
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
    await onlyKeysOf(s, P.managerB, [P.hrA], 'B on their first page');
    // Child lock nh-416.1 (NH-380 D-380.14): the sign-in makes no modules call of its own any more, so the held call may be the only one. It
    // is looked for from A's sign-out on; every call after it is let go still carries only B's token.
    await nextCallsCarry(s, out, P.managerB, /\/v1\/company\/modules$/, 'B\'s modules call');
    expect(api.since(after).filter((c) => c.token !== null && c.sub !== subOf(s, P.managerB)).map((c) => `${c.method} ${c.path}`), 'after the modules check no call carries anyone else\'s token').toEqual([]);
    noCallCarries(s, out, P.hrA, 'after A\'s sign-out');
    await signOutHere(page);
    await page.waitForTimeout(LATE);
    await nothingKept(s, 'after B signs out');
    await signedOutAfterReload(s, 'after B signs out');
  });

  // Child lock nh-416.1 (NH-380 D-380.14): a manager with Recruitment off is no longer refused, so the refused person is now a guest, and the
  // manager has a test of their own.
  test('AC-5 B, whose only group is guest, in another company, signs in after A signed out and is refused as today; only then A\'s held renewal answers: no Cognito token key (A\'s or B\'s) and no "last signed-in person" key, and a reload shows the sign-in page', async ({ page, signIn, cognito, pause, modules, api, answers }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules, api, answers };
    know(s, P.guestB, 'B');
    const release = await heldReadRenewal(s, P.hrA);
    const out = api.mark();
    await signOutHere(page);
    await signIn.signInAs(login(P.guestB));
    await expect(signIn.message(NO_ACCESS), 'B is refused as today').toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/sign-in(\?.*)?$/);
    await nothingKept(s, 'B refused, before A\'s late answer');
    // Spec check M-2: the late answer comes after the refusal.
    const late = answers.mark();
    release();
    await page.waitForTimeout(LATE);
    expect(answers.renewalsSince(late).map((a) => a.status), 'A\'s held renewal answered after B was refused').toEqual([200]);
    await nothingKept(s, 'after A\'s late answer');
    noCallCarries(s, out, P.hrA, 'after A\'s sign-out');
    await signedOutAfterReload(s, 'after A\'s late answer');
    await nothingKept(s, 'after a reload');
  });

  test('AC-5 B, a manager only in another company with Recruitment off, signs in after A signed out and lands on /team; only then A\'s held renewal answers: only B\'s keys are kept, no call carries A\'s token, a reload keeps B, and B\'s sign-out leaves no key', async ({ page, signIn, cognito, pause, modules, api, answers }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules, api, answers };
    know(s, P.managerB, 'B');
    modules!.answers.B = ['onboarding'];
    const release = await heldReadRenewal(s, P.hrA);
    const out = api.mark();
    await signOutHere(page);
    await signIn.signInAs(login(P.managerB));
    await expect(page, 'B lands on My team').toHaveURL(/\/team$/, { timeout: 20_000 });
    await expect(signIn.message(NO_ACCESS)).toHaveCount(0);
    const late = answers.mark();
    release();
    await page.waitForTimeout(LATE);
    expect(answers.renewalsSince(late).map((a) => a.status), 'A\'s held renewal answered after B was in').toEqual([200]);
    await onlyKeysOf(s, P.managerB, [P.hrA], 'after A\'s late answer');
    noCallCarries(s, out, P.hrA, 'after A\'s sign-out');
    await stillSignedInAfterReload(s, P.managerB, /\/team$/, NAME.B, P.hrA, NAME.A);
    await signOutHere(page);
    await page.waitForTimeout(LATE);
    await nothingKept(s, 'after B signs out');
    await signedOutAfterReload(s, 'after B signs out');
  });
});

// ================================================================ AC-6: a normal renewal (green by design)
test.describe('NH-416: a normal renewal (1280 and 390)', () => {
  test('AC-6 A\'s stale sign-in renews on a read with nobody signing out: the read goes on, the calls after it carry A\'s new token, A\'s keys stay, and after a reload A is still signed in', async ({ page, signIn, cognito, pause, modules, api, answers }) => {
    test.setTimeout(120_000);
    const s: S = { page, signIn, cognito, pause, modules, api, answers };
    const release = await heldReadRenewal(s, P.hrA);
    const before = answers.mark();
    const mark = api.mark();
    release();
    await expect.poll(() => api.since(mark).filter((c) => c.token !== null).length, { message: 'the waiting read goes on: a call goes out after the renewal', timeout: 15_000 }).toBeGreaterThan(0);
    await answers.settled();
    const renewed = answers.renewalsSince(before);
    expect(renewed.map((a) => a.status), 'the held renewal was answered').toEqual([200]);
    const after = api.since(mark).filter((c) => c.token !== null);
    expect(after.map((c) => c.sub), 'the calls after the renewal carry A\'s token').toEqual(after.map(() => subOf(s, P.hrA)));
    expect(after.map((c) => c.token === renewed[0]!.idToken), 'and it is the new token the renewal handed out').toEqual(after.map(() => true));
    await expect.poll(() => api.calls.filter((c) => /\/v1\/people$/.test(c.path) && c.sub === subOf(s, P.hrA)).length, { message: 'the People list was read with A\'s token', timeout: 15_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(LATE);
    await onlyKeysOf(s, P.hrA, [], 'after the renewal');
    await page.reload();
    await expect(page, 'still signed in after a reload').toHaveURL(/\/hr\/people$/, { timeout: 20_000 });
    await expect(ownName(page, P.hrA), 'their own name').toHaveCount(1, { timeout: 15_000 });
  });
});

