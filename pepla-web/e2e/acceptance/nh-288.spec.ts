import type { Locator, Page } from '@playwright/test';
import { ON_DEV, avatarButton, type SignInPage } from './support/fixtures';
import type { CognitoFake } from './support/cognito-fake';
import type { ModulesFake } from './support/mod-02/modules-fake';
import { WHO, companyIdIn, enter, iso, quiet, type Cand, type Co, type HireFake, type Who } from './support/rec-ui/harness';
import { personHeader, type RecordFake } from './support/rec-ui-02/record';
import type { EventsFake } from './support/rec-ui-02/notes';
import { IW, guest, inApp, interviewsDrawn, iv, person, readChosen, readRows, rowsOf, voted, type Entry, type InterviewsFake, type Iv } from './support/int-ui/interviews';
import {
  PEOPLE_A, PEOPLE_B, GUEST_TOKEN, SW, allowedWords, anyDrawer, bookedIv, cancelButton, choosePeople, drawerOf, errorOf, expect, field, fieldBox, main, mainButton,
  openReschedule, openSchedule, peopleOptions, pick, rescheduleButton, summaryOf, test as base, typeDate, wordsIn, type PanelSetting, type ScheduleFake,
} from './support/int-ui/schedule';

/**
 * NH-288 step A · INT-UI-02 leftovers: the Interviews tab draws an interview's length in the drawer's words (W-17, F-4); the Reschedule
 * drawer lets a Recruiter change or remove the interview's outside guest (F-1); a panel person with no name in any read shows as
 * "Name not set" (W-N13, N-1). Jira NH-288 (epic NH-223, amber). Lock acceptance-lock/nh-288 (new files only), with the child locks
 * acceptance-lock/int-ui-01.5 (the tab's length words in int-ui-01 AC-2) and acceptance-lock/int-ui-02.3 (int-ui-02 AC-6 no longer
 * says "no guest field on reschedule").
 * Spec: onboarding-cards/specs/NH-288.md, step A (rules A1 to A3, AC-A1 to AC-A7, decisions D-288.3 to D-288.5), checked in two rounds.
 * Where the spec is silent, cards/nh-288.md says what these tests take (T-288.1 up).
 *
 * The fakes are INT-UI-02's (support/int-ui/schedule.ts, unchanged). That fake takes `guest_email` on a reschedule as a change and
 * nothing more, so this file adds the server's guest rules on top of it for these tests only (`guestRules`, T-288.2), as
 * lambda/scheduleInterview/int01.mjs `act` does on develop 22e5ba0: a guest address the same as the stored one is no change; a new
 * address while guestAllowed is false is 400 INVALID_FIELD guest_email; a new address while interview_emails is not 'ON' is
 * 409 GUEST_EMAIL_OFF; `null` removes the guest (allowed with the switch off); a saved change replaces the GUEST line the next read sends.
 *
 * Every test runs at 1280 and 390 wide. Page time is 19 Nov 2026 10:00 in Johannesburg. No pepla-dev test (spec: the stand-ins prove
 * all of it). No test calls Bedrock or any paid AI.
 */

const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');

type Fx = {
  page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null; record: RecordFake | null;
  events: EventsFake | null; interviews: InterviewsFake | null; sched: ScheduleFake | null;
};

const BONGANI = 'cand-bongani';
const B_CAND = 'cand-b2';
const LINE = 'Bongani Mthembu · Fleet controller';
/** W-N13 (rule 7a, taken 6 Dec; Iggie can change it). */
const NAME_NOT_SET = 'Name not set';
const NALEDI = 'naledi@fleetwise.co.za';
const THANDI = 'thandi.new@fleetwise.co.za';
/** A time on a November 2026 day, given in Johannesburg hours. */
const sast = (day: number, hh: number, mm = 0) => iso(Date.UTC(2026, 10, day, hh - 2, mm));
const BAD_WORDS = /\b(null|undefined|NaN)\b|Invalid Date|\[object Object\]|⟦/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---------------------------------------------------------------- the server's guest rules on a reschedule (T-288.2)
type Act = (b: Record<string, unknown>, c: Cand, co: Co, interviewId: string, bad: (f: string) => [number, unknown], conflict: (c: string) => [number, unknown], notFound: [number, unknown]) => [number, unknown];
function addGuestRules(s: ScheduleFake): void {
  const inner = s as unknown as { act: Act };
  const act = inner.act.bind(s);
  inner.act = (b, c, co, interviewId, bad, conflict, notFound) => {
    if (!('guest_email' in b)) return act(b, c, co, interviewId, bad, conflict, notFound);
    const g = b['guest_email'];
    if (g !== null && !(typeof g === 'string' && EMAIL.test(g))) return bad('guest_email');
    const x = s.listOf(c.id).find((i) => i.id === interviewId);
    if (!x) return notFound;
    const pc: PanelSetting = s.panelConfig[co] ?? {};
    const stored = x.panel.find((e) => e.kind === 'GUEST')?.email ?? null;
    if ((g ?? null) === stored) {
      // The same guest is no change: the rest of the body decides (nothing else changed is 400 action, as the server).
      const { guest_email: _g, ...rest } = b;
      return act(rest, c, co, interviewId, bad, conflict, notFound);
    }
    if (typeof g === 'string' && pc.guestAllowed === false) return bad('guest_email');
    const past = b['at'] !== undefined && typeof b['at'] === 'string' && Date.parse(b['at']) <= s.now;
    if (typeof g === 'string' && pc.interview_emails !== 'ON' && !past) return conflict('GUEST_EMAIL_OFF');
    const [status, answer] = act(b, c, co, interviewId, bad, conflict, notFound);
    if (status === 200) x.panel = [...x.panel.filter((e) => e.kind !== 'GUEST'), ...(typeof g === 'string' ? [guest(null, 'WAITING', { email: g })] : [])];
    return [status, answer];
  };
}
const test = base.extend<{ guestRules: void }>({
  guestRules: [async ({ sched }, use) => { if (sched) addGuestRules(sched); await use(); }, { auto: true }],
});

// ---------------------------------------------------------------- helpers
async function asRecruiter(fx: Fx, who: Who = WHO.recruiterA): Promise<void> {
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, who);
}
async function openAt(page: Page, id: string, query = ''): Promise<void> {
  await page.goto(`/hire/candidates/${id}${query}`);
  await expect(personHeader(page).or(main(page).getByText(IW.notFound, { exact: true })).first()).toBeVisible();
}
/** Signs in as A's Recruiter and opens Bongani's Interviews tab with these interviews. */
async function onTab(fx: Fx, list: Iv[], query = '?tab=interviews'): Promise<void> {
  fx.sched!.set(BONGANI, list, { done: 1, total: 3 });
  await asRecruiter(fx);
  await openAt(fx.page, BONGANI, query);
  await interviewsDrawn(fx.page);
}
async function chooseRow(page: Page, n: number): Promise<void> {
  await rowsOf(page).nth(n).click();
  await expect.poll(async () => (await readRows(page)).findIndex((r) => r.selected), { message: `row ${n} is chosen` }).toBe(n);
}
async function press(d: Locator, name: string = SW.reschedule): Promise<void> {
  await mainButton(d, name).click();
  await quiet(d.page());
}
/** Opens the reschedule drawer when the guest field must show, and fails at once when it does not. */
async function openWithGuest(page: Page, typeKey = 'CULTURE_FIT'): Promise<Locator> {
  const d = await openReschedule(page, typeKey);
  await expect(field(d, SW.guest), 'the guest field shows on reschedule (rule A2)').toBeVisible();
  return d;
}
const lastWrite = (s: ScheduleFake) => s.writes.at(-1)!;
const bodyOf = (s: ScheduleFake) => lastWrite(s).body as Record<string, unknown>;
const sortedPanel = (b: unknown) => [...(((b as Record<string, unknown>)['panel'] as string[]) ?? [])].sort();
/** The drawer's field labels in order (as int-ui-02 AC-2 reads them). */
const labelsOf = (d: Locator) => d.evaluate((el) => [...el.querySelectorAll('.pp-field__label, legend')].map((l) => (l.textContent ?? '').replace('(optional)', '').replace('*', '').replace(/\s+/g, ' ').trim()).filter((t, i, a) => t && a.indexOf(t) === i));
/** A booked culture fit interview: online, Lerato and Sipho, and an outside guest as the read sends one to a Recruiter (no name, its email). */
const guestIv = (extra: Partial<Iv> = {}) => bookedIv('iv-r', sast(24, 10), {
  type: 'CULTURE_FIT', length_minutes: 90, where: 'ONLINE', place: null, video_link: 'https://meet.example.test/bongani', sequence: 2,
  panel: [person('Lerato Mokoena', 'WAITING', { person_id: 'sub-a-lerato' }), person('Sipho Ndlovu', 'WAITING', { person_id: 'sub-a-sipho' }), guest(null, 'WAITING', { email: NALEDI })],
  ...extra,
});
const noGuestIv = (extra: Partial<Iv> = {}) => guestIv({ panel: [person('Lerato Mokoena', 'WAITING', { person_id: 'sub-a-lerato' })], ...extra });

// ================================================================ AC-A1 Tab length
test.describe('AC-A1 Tab length', () => {
  test.beforeEach(noBackendOnly);

  test('AC-A1 Interviews of 60, 90, 45, 240 and 15 minutes show "1 hour", "1 hour 30 minutes", "45 minutes", "4 hours", "15 minutes" on the tab, never "60 minutes" or "90 minutes"; one with no length shows neither "minutes" nor "hour"; each is the same words the drawer\'s Length list gives that length (one set of words, F-4)', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    const done = (id: string, day: number, length: number | null) => iv(id, sast(day, 9), 'COMPLETED', { length_minutes: length, type: 'TECHNICAL', panel: [voted('Sipho Ndlovu', 'YES', 4)] });
    const cases: Array<[number | null, string | null]> = [[60, '1 hour'], [90, '1 hour 30 minutes'], [45, '45 minutes'], [240, '4 hours'], [15, '15 minutes'], [null, null]];
    await onTab(fx, cases.map(([m], i) => done(`iv-len-${i}`, 3 + i, m)));
    const shown: Record<number, string> = {};
    for (const [i, [m, words]] of cases.entries()) {
      await chooseRow(page, i);
      const c = await readChosen(page);
      expect(c.text, `${m}: no old minutes words`).not.toMatch(/\b(60|90|120|180|240) minutes\b|Length\s*\d/);
      if (words === null) { expect(c.text, 'no length: nothing about a length').not.toMatch(/minutes|hour/i); continue; }
      expect(c.text, `${m} minutes`).toMatch(new RegExp(`(^|\\s)${words}(\\s|$)`));
      if (m === 60) expect(c.text, '60 is "1 hour" alone').not.toMatch(/\b1 hour \d/);
      shown[m!] = words;
    }
    // The drawer's own Length list gives the same words for the same lengths: the tab and the drawer cannot drift apart.
    const d = await openSchedule(page);
    const options = await field(d, SW.length).evaluate((el) => Object.fromEntries([...(el as HTMLSelectElement).options].filter((o) => o.value).map((o) => [o.value, (o.textContent ?? '').trim()])));
    for (const [m, words] of Object.entries(shown)) expect(options[m], `the drawer's words for ${m}`).toBe(words);
  });
});

// ================================================================ AC-A2 Guest field on reschedule
test.describe('AC-A2 Guest field shows', () => {
  test.beforeEach(noBackendOnly);

  test('AC-A2 With interview_emails \'ON\' and guestAllowed not false the reschedule drawer shows "Add a guest by email" with "(optional)" and W-2, after Panel and before "Reason for the change", filled with the read guest address; with the switch off, missing, or guestAllowed false: no guest field and no W-2', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    await onTab(fx, [guestIv()], '?tab=interviews&interview=iv-r');
    const cases: Array<[PanelSetting, boolean]> = [
      [{ interview_emails: 'ON', guestAllowed: true }, true],
      [{ interview_emails: 'ON' }, true],
      [{ interview_emails: 'ON', guestAllowed: false }, false],
      [{ interview_emails: 'OFF', guestAllowed: true }, false],
      [{ guestAllowed: true }, false],
      [{ interview_emails: 'ON', candidate_interview_emails: 'ON' }, true],
    ];
    for (const [setting, shows] of cases) {
      const what = JSON.stringify(setting);
      sched!.panelConfig.A = setting;
      const d = await openReschedule(page, 'CULTURE_FIT');
      await expect(field(d, SW.guest), `${what}: guest field`).toHaveCount(shows ? 1 : 0);
      await expect(d.getByText(SW.guestHelp, { exact: true }), `${what}: W-2`).toHaveCount(shows ? 1 : 0);
      const labels = await labelsOf(d);
      if (shows) {
        await expect(field(d, SW.guest), what).toBeVisible();
        await expect(field(d, SW.guest), `${what}: the read guest address`).toHaveValue(NALEDI);
        await expect(field(d, SW.guest)).toHaveAttribute('maxlength', '254');
        await expect(fieldBox(d, SW.guest).locator('.pp-field__optional'), what).toHaveText(SW.optional);
        expect(labels.slice(labels.indexOf(SW.panel), labels.indexOf(SW.panel) + 3), `${what}: after Panel, before the reason`).toEqual([SW.panel, SW.guest, SW.reason]);
      } else expect(labels, what).not.toContain(SW.guest);
      await expect(mainButton(d, SW.reschedule), `${what}: nothing changed yet`).toBeDisabled();
      await cancelButton(d).click();
      await expect(d).toBeHidden();
    }
    expect(sched!.writes).toHaveLength(0);
  });

  test('AC-A2 An interview with no guest opens with the guest field empty; a guest field the read never filled sends nothing', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    sched!.panelConfig.A = { interview_emails: 'ON' };
    await onTab(fx, [noGuestIv()], '?tab=interviews&interview=iv-r');
    const d = await openReschedule(page, 'CULTURE_FIT');
    await expect(field(d, SW.guest)).toBeVisible();
    await expect(field(d, SW.guest)).toHaveValue('');
    await field(d, SW.guest).fill('   ');
    await page.waitForTimeout(200);
    await expect(mainButton(d, SW.reschedule), 'spaces only is no guest: no change').toBeDisabled();
    await pick(d, SW.length, '2 hours');
    await press(d);
    await expect(d).toBeHidden();
    expect(bodyOf(sched!)).toEqual({ action: 'reschedule', length_minutes: 120 });
  });
});

// ================================================================ AC-A3 Guest change and removal
test.describe('AC-A3 Guest change and removal', () => {
  test.beforeEach(noBackendOnly);

  test('AC-A3 Changing only the address sends exactly `{ action, guest_email }` trimmed; the same address with spaces is no change; emptying it sends `guest_email: null`; adding a guest where there was none sends the address. Each press sends one PATCH with one Idempotency-Key, never `type`, and the next read shows the new guest', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    sched!.panelConfig.A = { interview_emails: 'ON' };
    const x = guestIv();
    await onTab(fx, [x], '?tab=interviews&interview=iv-r');
    // The same address with spaces round it: no change.
    let d = await openWithGuest(page);
    await field(d, SW.guest).fill(`  ${NALEDI}  `);
    await page.waitForTimeout(200);
    await expect(mainButton(d, SW.reschedule), 'the same address, trimmed, is no change').toBeDisabled();
    // A reason alone is still no change.
    await field(d, SW.reason).fill('New guest');
    await page.waitForTimeout(200);
    await expect(mainButton(d, SW.reschedule), 'a reason alone is no change').toBeDisabled();
    await field(d, SW.reason).fill('');
    // A new address alone.
    await field(d, SW.guest).fill(`  ${THANDI} `);
    await expect(mainButton(d, SW.reschedule), 'a guest change alone is a change').toBeEnabled();
    let n = sched!.writes.length;
    await press(d);
    await expect(d).toBeHidden();
    expect(sched!.writes.length - n, 'one PATCH').toBe(1);
    expect(lastWrite(sched!).method).toBe('PATCH');
    expect(lastWrite(sched!).path).toBe(`/v1/candidates/${BONGANI}/interviews/iv-r`);
    expect(bodyOf(sched!)).toEqual({ action: 'reschedule', guest_email: THANDI });
    expect(lastWrite(sched!).idempotencyKey).toBeTruthy();
    expect(lastWrite(sched!).status).toBe(200);
    // The next read gives the new guest; the drawer opens with it.
    d = await openWithGuest(page);
    await expect(field(d, SW.guest)).toHaveValue(THANDI);
    // Emptied: the guest is removed with null, not "".
    await field(d, SW.guest).fill('');
    await expect(mainButton(d, SW.reschedule)).toBeEnabled();
    n = sched!.writes.length;
    await press(d);
    await expect(d).toBeHidden();
    expect(sched!.writes.length - n).toBe(1);
    expect(bodyOf(sched!)).toEqual({ action: 'reschedule', guest_email: null });
    expect(bodyOf(sched!)['guest_email'], 'null, not an empty string').toBeNull();
    expect(lastWrite(sched!).status).toBe(200);
    expect(x.panel.some((e) => e.kind === 'GUEST'), 'the guest is gone on the server').toBe(false);
    // No guest now: adding one sends the address.
    d = await openWithGuest(page);
    await expect(field(d, SW.guest)).toHaveValue('');
    await field(d, SW.guest).fill(NALEDI);
    await press(d);
    await expect(d).toBeHidden();
    expect(bodyOf(sched!)).toEqual({ action: 'reschedule', guest_email: NALEDI });
    for (const w of sched!.writes) expect(w.body as object, 'never `type`').not.toHaveProperty('type');
    expect(new Set(sched!.writes.map((w) => w.idempotencyKey)).size, 'a new key per opening').toBe(sched!.writes.length);
  });

  test('AC-A3 Body key order: a guest change with a new time sends `action`, `at`, `guest_email`; with a length and a reason it sends `action`, `length_minutes`, `guest_email`, `reason_note` (reason last)', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    sched!.panelConfig.A = { interview_emails: 'ON' };
    await onTab(fx, [guestIv()], '?tab=interviews&interview=iv-r');
    let d = await openWithGuest(page);
    await typeDate(d, '26 Nov 2026');
    await field(d, SW.guest).fill(THANDI);
    await press(d);
    await expect(d).toBeHidden();
    expect(bodyOf(sched!)).toEqual({ action: 'reschedule', at: '2026-11-26T10:00:00+02:00', guest_email: THANDI });
    expect(Object.keys(bodyOf(sched!))).toEqual(['action', 'at', 'guest_email']);
    d = await openWithGuest(page);
    await pick(d, SW.length, '2 hours');
    await field(d, SW.guest).fill('');
    await field(d, SW.reason).fill('  Guest cannot come  ');
    await press(d);
    await expect(d).toBeHidden();
    expect(bodyOf(sched!)).toEqual({ action: 'reschedule', length_minutes: 120, guest_email: null, reason_note: 'Guest cannot come' });
    expect(Object.keys(bodyOf(sched!))).toEqual(['action', 'length_minutes', 'guest_email', 'reason_note']);
  });

  test('AC-A3 The request key with a guest change: a retry after a failed save with nothing changed reuses the key; a retry after the address changed uses a new one', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    sched!.panelConfig.A = { interview_emails: 'ON' };
    await onTab(fx, [guestIv()], '?tab=interviews&interview=iv-r');
    const d = await openWithGuest(page);
    await field(d, SW.guest).fill(THANDI);
    sched!.refuse({ kind: 'reschedule', status: 500, body: { error: 'Internal error' } });
    await press(d);
    await expect(d.getByText(SW.saveFail, { exact: true })).toBeVisible();
    await expect(field(d, SW.guest), 'a failed save keeps the address').toHaveValue(THANDI);
    sched!.refuse({ kind: 'reschedule', status: 500, body: { error: 'Internal error' } });
    await press(d);
    const [a, b] = sched!.writes.slice(-2);
    expect(b!.idempotencyKey, 'unchanged retry: same key').toBe(a!.idempotencyKey);
    expect(b!.body).toEqual(a!.body);
    await field(d, SW.guest).fill('thandi.other@fleetwise.co.za');
    await press(d);
    await expect(d).toBeHidden();
    const c = lastWrite(sched!);
    expect(c.body).toEqual({ action: 'reschedule', guest_email: 'thandi.other@fleetwise.co.za' });
    expect(c.idempotencyKey, 'changed body: new key').not.toBe(a!.idempotencyKey);
    expect(sched!.writes).toHaveLength(3);
  });
});

// ================================================================ AC-A4 Guest checks and answers
test.describe('AC-A4 Guest checks and answers', () => {
  test.beforeEach(noBackendOnly);

  test('AC-A4 "naledi@" shows "Enter an email address, like name@company.co.za" under the field and in the summary and sends nothing; a 400 INVALID_FIELD guest_email shows the same line on the field and keeps the address', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    sched!.panelConfig.A = { interview_emails: 'ON' };
    await onTab(fx, [guestIv()], '?tab=interviews&interview=iv-r');
    const d = await openWithGuest(page);
    await field(d, SW.guest).fill('naledi@');
    await press(d);
    expect(await errorOf(fieldBox(d, SW.guest))).toBe(SW.emailWrong);
    expect(await summaryOf(d)).toEqual({ heading: 'Fix 1 thing to continue', lines: [`${SW.guest}: ${SW.emailWrong}`] });
    expect(sched!.writes, 'nothing is sent').toHaveLength(0);
    await field(d, SW.guest).fill(THANDI);
    sched!.refuse({ kind: 'reschedule', status: 400, body: { error: 'Bad request', code: 'INVALID_FIELD', field: 'guest_email' } });
    await press(d);
    expect(lastWrite(sched!).status).toBe(400);
    expect(await errorOf(fieldBox(d, SW.guest))).toBe(SW.emailWrong);
    await expect(field(d, SW.guest)).toHaveValue(THANDI);
    await expect(d).toBeVisible();
  });

  test('AC-A4 GUEST_EMAIL_OFF (the switch went off meanwhile) reads the settings again, the guest field goes with its value, the save-failure line shows, and the next press sends the other changes with no `guest_email` (not null: the guest stays)', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    sched!.panelConfig.A = { interview_emails: 'ON' };
    const x = guestIv();
    await onTab(fx, [x], '?tab=interviews&interview=iv-r');
    const d = await openWithGuest(page);
    await pick(d, SW.length, '2 hours');
    await field(d, SW.guest).fill(THANDI);
    sched!.panelConfig.A = { interview_emails: 'OFF' };
    const reads = sched!.of('options').length; // child lock nh-288.1: the drawer's settings come from the options read (NH-348)
    await press(d);
    expect(lastWrite(sched!).status).toBe(409);
    expect((lastWrite(sched!).body as Record<string, unknown>)['guest_email']).toBe(THANDI);
    await expect(d.getByText(SW.saveFail, { exact: true })).toBeVisible();
    expect(sched!.of('options').length - reads, 'the settings are read again').toBe(1);
    await expect(field(d, SW.guest), 'the field goes').toHaveCount(0);
    await expect(d.getByText(SW.guestHelp, { exact: true })).toHaveCount(0);
    const values = await d.evaluate((el) => [...el.querySelectorAll('input, textarea')].map((i) => (i as HTMLInputElement).value).join(' '));
    expect(values, 'the typed address is not kept in any field').not.toContain(THANDI);
    await press(d);
    await expect(d).toBeHidden();
    const body = bodyOf(sched!);
    expect(body).toEqual({ action: 'reschedule', length_minutes: 120 });
    expect(body, 'nothing about the guest, not even null').not.toHaveProperty('guest_email');
    expect(lastWrite(sched!).status).toBe(200);
    expect(x.panel.find((e) => e.kind === 'GUEST')?.email, 'the guest already on the interview stays').toBe(NALEDI);
  });

  test('AC-A4 With the guest field hidden (switch off, or guestAllowed false) a change to the interview never sends `guest_email`, and the guest already on it stays', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    const x = guestIv();
    await onTab(fx, [x], '?tab=interviews&interview=iv-r');
    for (const setting of [{ interview_emails: 'OFF' }, { interview_emails: 'ON', guestAllowed: false }, {}] as PanelSetting[]) {
      sched!.panelConfig.A = setting;
      const d = await openReschedule(page, 'CULTURE_FIT');
      await expect(field(d, SW.guest)).toHaveCount(0);
      await pick(d, SW.length, (await field(d, SW.length).evaluate((el) => (el as HTMLSelectElement).selectedOptions[0]?.textContent?.trim())) === '2 hours' ? '45 minutes' : '2 hours');
      await press(d);
      await expect(d).toBeHidden();
      expect(Object.keys(bodyOf(sched!)), JSON.stringify(setting)).toEqual(['action', 'length_minutes']);
      expect(x.panel.find((e) => e.kind === 'GUEST')?.email, `${JSON.stringify(setting)}: the guest stays`).toBe(NALEDI);
    }
    for (const w of sched!.writes) expect(w.body as object).not.toHaveProperty('guest_email');
  });
});

// ================================================================ AC-A5 Unnamed person
test.describe('AC-A5 Unnamed person', () => {
  test.beforeEach(noBackendOnly);

  test('AC-A5 A panel person the people read does not offer and whose read entry has no name shows as "Name not set", chosen; no option is empty and no id shows; a person the people read offers keeps its name; leaving them is no change; removing the unnamed one sends `panel` without that id', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    sched!.unlisted.A.push('sub-a-ghost-7f2c');
    // Three people offered, so the list (three plus the unnamed one) fits under the field at 1280x800 and every option can be clicked.
    sched!.people.A = PEOPLE_A.slice(0, 3);
    const panel: Entry[] = [
      person('Lerato Mokoena', 'WAITING', { person_id: 'sub-a-lerato' }),
      person(null, 'WAITING', { person_id: 'sub-a-ghost-7f2c' }),
      person(null, 'WAITING', { person_id: 'sub-a-sipho' }),
    ];
    await onTab(fx, [guestIv({ panel })], '?tab=interviews&interview=iv-r');
    const d = await openReschedule(page, 'CULTURE_FIT');
    const options = await peopleOptions(d);
    expect(options.filter((o) => !o.name), 'no empty option').toEqual([]);
    expect(options.filter((o) => o.name === NAME_NOT_SET), 'one "Name not set", chosen').toEqual([{ name: NAME_NOT_SET, chosen: true }]);
    expect(options.filter((o) => o.chosen).map((o) => o.name).sort(), 'the people read\'s name for Sipho').toEqual(['Lerato Mokoena', NAME_NOT_SET, 'Sipho Ndlovu'].sort());
    expect(options.map((o) => o.name), 'Sipho once').toEqual([...new Set(options.map((o) => o.name))]);
    const text = (await wordsIn(d)).join(' | ');
    expect(text, 'no id shows').not.toMatch(/sub-a-/);
    expect(await d.innerText()).not.toMatch(/sub-a-/);
    await expect(mainButton(d, SW.reschedule), 'leaving them is no change').toBeDisabled();
    await choosePeople(d, [NAME_NOT_SET]);
    await press(d);
    await expect(d).toBeHidden();
    expect(lastWrite(sched!).status).toBe(200);
    expect(sortedPanel(bodyOf(sched!))).toEqual(['sub-a-lerato', 'sub-a-sipho']);
    expect({ ...bodyOf(sched!), panel: 'x' }).toEqual({ action: 'reschedule', panel: 'x' });
  });
});

// ================================================================ AC-A6 Nothing leaks, nothing new shows
test.describe('AC-A6 Nothing leaks, nothing new shows', () => {
  test.beforeEach(noBackendOnly);

  test('AC-A6 Every visible string and accessible name in the reschedule drawer (guest field filled, a wrong address, GUEST_EMAIL_OFF, an unnamed person) is an approved word, a W-N line, "Name not set" or a date picker word, with no "null", "undefined", "NaN" or "⟦"; the W-5 line shows only with both switches \'ON\'; no request carries a company or asks the people read for candidateId; no guest token is drawn', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    sched!.panelConfig.A = { interview_emails: 'ON' };
    sched!.unlisted.A.push('sub-a-ghost-7f2c');
    const ghost = guestIv({ id: 'iv-g', at: sast(27, 9), type: 'FINAL', panel: [person(null, 'WAITING', { person_id: 'sub-a-ghost-7f2c' }), guest(null, 'WAITING', { email: NALEDI })] });
    await onTab(fx, [guestIv(), ghost], '?tab=interviews&interview=iv-r');
    const typed = ['naledi@', THANDI, NALEDI, '24 Nov 2026', '27 Nov 2026', 'https://meet.example.test/bongani'];
    const ok = allowedWords({ typeLabels: ['Phone screen', 'Technical', 'Behavioral', 'Culture fit', 'Final'], people: [...PEOPLE_A.map((x) => x.name), NAME_NOT_SET], first: 'Bongani', extra: [...typed, LINE] });
    const check = async (d: Locator, state: string) => {
      const words = await wordsIn(d);
      expect(words.length, `${state}: words were read`).toBeGreaterThan(0);
      expect(words.filter((w) => !ok(w)), `${state}: only allowed words`).toEqual([]);
      expect(words.join(' | '), state).not.toMatch(BAD_WORDS);
      expect(await d.innerText(), state).not.toMatch(BAD_WORDS);
      expect(await d.evaluate((el) => el.outerHTML), state).not.toContain('⟦');
      await expect(d.getByText(SW.w5Line, { exact: true }), `${state}: no W-5 line with candidate emails off (Q-1)`).toHaveCount(0);
      expect(await page.content(), `${state}: no guest token`).not.toContain(GUEST_TOKEN);
    };
    let d = await openWithGuest(page);
    await expect(field(d, SW.guest)).toHaveValue(NALEDI);
    await check(d, 'guest field filled');
    await field(d, SW.guest).fill('naledi@');
    await press(d);
    await expect.poll(() => errorOf(fieldBox(d, SW.guest))).toBe(SW.emailWrong);
    await check(d, 'a wrong address');
    await field(d, SW.guest).fill(THANDI);
    sched!.panelConfig.A = { interview_emails: 'OFF' };
    await press(d);
    await expect(d.getByText(SW.saveFail, { exact: true })).toBeVisible();
    await check(d, 'GUEST_EMAIL_OFF');
    await cancelButton(d).click();
    await expect(d).toBeHidden();
    sched!.panelConfig.A = { interview_emails: 'ON' };
    await chooseRow(page, (await readRows(page)).findIndex((r) => r.text.includes('Final')));
    d = await openReschedule(page, 'FINAL');
    await check(d, 'an unnamed person');
    await cancelButton(d).click();
    // Both switches on: the W-5 line shows (approved), next to the guest field.
    sched!.panelConfig.A = { interview_emails: 'ON', candidate_interview_emails: 'ON' };
    d = await openReschedule(page, 'FINAL');
    await expect(field(d, SW.guest)).toBeVisible();
    await expect(d.getByText(SW.w5Line, { exact: true })).toBeVisible();
    await cancelButton(d).click();
    for (const c of sched!.requests) expect(companyIdIn(c), `${c.method} ${c.path}`).toEqual([]);
    expect(sched!.of('people').map((c) => c.query), 'the people read never asks for candidateId').toEqual(sched!.of('people').map(() => ({})));
  });

  test('AC-A6 A typed guest address never reaches the address bar, local or session storage, or the browser console, before or after it is saved', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    const said: string[] = [];
    page.on('console', (m) => said.push(m.text()));
    sched!.panelConfig.A = { interview_emails: 'ON' };
    await onTab(fx, [guestIv()], '?tab=interviews&interview=iv-r');
    const d = await openWithGuest(page);
    await field(d, SW.guest).fill(THANDI);
    const stored = () => page.evaluate(() => JSON.stringify({ l: { ...localStorage }, s: { ...sessionStorage }, url: location.href, hist: JSON.stringify(history.state ?? null) }));
    expect(await stored(), 'typed, not saved').not.toContain('thandi.new');
    await press(d);
    await expect(d).toBeHidden();
    expect(bodyOf(sched!)).toEqual({ action: 'reschedule', guest_email: THANDI });
    expect(await stored(), 'saved').not.toContain('thandi.new');
    expect(said.filter((t) => t.includes('thandi.new') || t.includes('naledi@')), 'nothing in the console').toEqual([]);
  });

  test('AC-A6 A\'s Recruiter changes the guest in the reschedule drawer and signs out with it open; B\'s Recruiter signs in on the page the app left (no reload) and opens B\'s reschedule drawer: none of A\'s guest addresses shows at any moment, and B\'s guest field starts empty', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    sched!.panelConfig.A = { interview_emails: 'ON' };
    sched!.panelConfig.B = { interview_emails: 'ON' };
    sched!.set(B_CAND, [bookedIv('iv-b', sast(25, 11), { type: 'TECHNICAL', panel: [person('Lindiwe Peters', 'WAITING', { person_id: 'sub-b-lindiwe' })] })]);
    await onTab(fx, [guestIv()], '?tab=interviews&interview=iv-r');
    const d = await openWithGuest(page);
    await expect(field(d, SW.guest)).toHaveValue(NALEDI);
    await field(d, SW.guest).fill('a.guest@bongani-only.co.za');
    await avatarButton(page).dispatchEvent('click');
    await page.getByRole('menuitem', { name: 'Sign out', exact: true }).dispatchEvent('click');
    await expect(page).toHaveURL(/\/sign-in/);
    await expect(anyDrawer(page), 'signing out closes the drawer').toHaveCount(0);
    const aWords = ['a.guest@bongani-only.co.za', NALEDI, 'Bongani'];
    await page.evaluate((words) => {
      const seen: string[] = [];
      (window as unknown as { __seenA: string[] }).__seenA = seen;
      const look = () => {
        const all = `${document.documentElement.outerHTML} ${[...document.querySelectorAll('input, textarea')].map((x) => (x as HTMLInputElement).value).join(' ')}`;
        for (const w of words) if (all.includes(w)) seen.push(`${w} at ${location.pathname}${location.search}`);
      };
      new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
      document.addEventListener('input', look, true);
      look();
    }, aWords);
    const seenA = () => page.evaluate(() => (window as unknown as { __seenA?: string[] }).__seenA ?? ['the watcher is gone: the page was loaded again']);
    modules!.answers.B = ['onboarding', 'recruitment'];
    const who = WHO.recruiterB;
    if (cognito!.subOf(who.email) === undefined) cognito!.addAccount(who);
    modules!.assign(who.email, who.company);
    hire!.assign(who);
    await signIn.signInAs(who);
    await expect(page).toHaveURL(who.lands!);
    await inApp(page, `/hire/candidates/${B_CAND}?tab=interviews&interview=iv-b`);
    await interviewsDrawn(page);
    const b = await openReschedule(page, 'TECHNICAL');
    await expect(field(b, SW.guest), 'B\'s guest field shows').toBeVisible();
    await expect(field(b, SW.guest)).toHaveValue('');
    await quiet(page);
    expect((await peopleOptions(b)).map((x) => x.name)).toEqual(PEOPLE_B.map((x) => x.name));
    expect(await seenA(), 'nothing of A at any moment').toEqual([]);
  });
});

// ================================================================ AC-A7 Phone and keyboard
test.describe('AC-A7 Phone and keyboard', () => {
  test.beforeEach(noBackendOnly);

  test('AC-A7 The guest field and "Reschedule" are visible, not covered and not under the top bar, and nothing scrolls sideways (at 390 and at 1280)', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    sched!.panelConfig.A = { interview_emails: 'ON' };
    await onTab(fx, [guestIv()], '?tab=interviews&interview=iv-r');
    const d = await openWithGuest(page);
    await field(d, SW.guest).fill(THANDI);
    await page.waitForTimeout(600); // the drawer's slide-in
    await expect(field(d, SW.guest)).toBeVisible();
    const problems = await d.evaluate(async (drawer, label) => {
      const out: string[] = [];
      const width = document.documentElement.clientWidth;
      const box = [...drawer.querySelectorAll<HTMLElement>('.pp-field')].find((f) => (f.querySelector('.pp-field__label')?.textContent ?? '').includes(label));
      if (!box) return [`no field "${label}"`];
      const targets = [box.querySelector<HTMLElement>('.pp-field__label')!, box.querySelector<HTMLElement>('input')!, ...drawer.querySelectorAll<HTMLElement>('.pp-drawer__footer button')];
      for (const el of targets) {
        el.scrollIntoView({ block: 'center', inline: 'nearest' });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const r = el.getBoundingClientRect();
        const name = `${el.tagName.toLowerCase()} "${(el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 30)}"`;
        if (r.width === 0 || r.height === 0) { out.push(`${name} is not visible`); continue; }
        if (r.left < -1 || r.right > width + 1) out.push(`${name} is cut off sideways`);
        if (r.top < 0 || r.bottom > innerHeight + 1) out.push(`${name} is off screen`);
        const hit = document.elementFromPoint(Math.min(Math.max(r.left + r.width / 2, 1), width - 1), Math.min(Math.max(r.top + Math.min(r.height / 2, 10), 1), innerHeight - 1));
        if (hit && !el.contains(hit) && !hit.contains(el)) out.push(`${name} is covered by ${hit.tagName.toLowerCase()}.${String(hit.className).split(' ')[0]}`);
        const bar = document.querySelector('pp-top-navigation');
        const b = bar?.getBoundingClientRect();
        if (b && b.height && r.top < b.bottom && r.bottom > b.top) { const top = document.elementFromPoint(r.left + r.width / 2, Math.max(r.top + 2, b.top + 1)); if (top && bar!.contains(top)) out.push(`${name} is under the top bar`); }
      }
      if (document.documentElement.scrollWidth > width + 1) out.push(`the page scrolls sideways (${document.documentElement.scrollWidth})`);
      const body = drawer.querySelector('.pp-drawer__body');
      if (body && body.scrollWidth > body.clientWidth + 1) out.push('the drawer body scrolls sideways');
      return out;
    }, SW.guest);
    expect(problems).toEqual([]);
    await expect(mainButton(d, SW.reschedule)).toBeVisible();
    await expect(mainButton(d, SW.reschedule)).toBeInViewport();
  });

  test('AC-A7 The guest change can be made with the keyboard only: Reschedule opened with Enter, Tab to the guest field, a new address typed, Tab to "Reschedule", Enter sends `{ action, guest_email }`', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
    sched!.panelConfig.A = { interview_emails: 'ON' };
    await onTab(fx, [guestIv()], '?tab=interviews&interview=iv-r');
    await rescheduleButton(page).focus();
    await page.keyboard.press('Enter');
    const d = drawerOf(page, 'Reschedule the culture fit interview');
    await expect(field(d, SW.guest)).toBeVisible();
    const tabTo = async (target: Locator, what: string) => {
      for (let i = 0; i < 30; i++) {
        if (await target.evaluate((el) => el === document.activeElement)) return;
        await page.keyboard.press('Tab');
      }
      throw new Error(`Tab never reached ${what}`);
    };
    await tabTo(field(d, SW.guest), 'the guest field');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type(THANDI);
    await expect(field(d, SW.guest)).toHaveValue(THANDI);
    await tabTo(mainButton(d, SW.reschedule), 'Reschedule');
    await page.keyboard.press('Enter');
    await expect(d).toBeHidden();
    expect(bodyOf(sched!)).toEqual({ action: 'reschedule', guest_email: THANDI });
  });
});
