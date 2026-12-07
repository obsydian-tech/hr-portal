import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page, Request } from '@playwright/test';
import { ON_DEV, avatarButton, type SignInPage } from '../fixtures';
import type { CognitoFake } from '../cognito-fake';
import type { ModulesFake } from '../mod-02/modules-fake';
import { COMPANY_ID, WHO, enter, iso, quiet, watchErrors, type HireFake, type Who } from '../rec-ui/harness';
import { personHeader, type RecordFake } from '../rec-ui-02/record';
import type { EventsFake } from '../rec-ui-02/notes';
import { IW, inApp, interviewsDrawn, iv, person, readChosen, readRows, type InterviewsFake, type Iv } from '../int-ui/interviews';
import {
  DEFAULT_TYPES, PEOPLE_A, PEOPLE_B, SW, anyDrawer, bookedIv, choosePeople, drawerOf, errorOf, expect, field, fieldBox, fillBooking, main, mainButton, openReschedule,
  openSchedule, panelMax, pick, rescheduleButton, selectOptions, selected, test, w3, type ScheduleFake, type TypeSetting,
} from '../int-ui/schedule';
import { REPO } from '../rec-14/lambda-harness';

/**
 * NH-348 page criteria (AC-7 to AC-12) and the pepla-dev check (AC-13). Called from nh-348.spec.ts.
 *
 * The INT-UI fakes (support/int-ui/schedule.ts, child lock int-ui-02.4) answer `GET /v1/candidates/{id}/interview-options` from the
 * same per-company types and panel settings their booking check uses: the company's own type list (else the five built-in keys),
 * `label` the company's own saved name (trimmed; null on the built-in list and where it is the built-in name, D-348.10), the length
 * only where the company saved one, `panel_size` from the company's PANEL_CONFIG panelSize for the candidate's level (else the
 * record options' size, else 3), the two switches 'ON' or 'OFF'. Every options answer is checked against api/openapi.yaml.
 * Page time is 19 Nov 2026 10:00 in Johannesburg, as INT-UI-02's.
 */

type Fx = {
  page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null; record: RecordFake | null;
  events: EventsFake | null; interviews: InterviewsFake | null; sched: ScheduleFake | null;
};
const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
const BONGANI = 'cand-bongani';
const B_CAND = 'cand-b2';
const sast = (day: number, hh: number, mm = 0) => iso(Date.UTC(2026, 10, day, hh - 2, mm));
const OPTIONS = (id: string) => `/v1/candidates/${id}/interview-options`;
const LONG = 'Leadership and culture conversation part';
const LONG2 = 'Leadership and culture conversation pt 2'; // 40 characters, a company's own name (AC-12)
const sizes = (n: number) => ({ JUNIOR: n, MID: n, SENIOR: n });

/** A's own types: own names, a type whose saved name is the built-in one (null: today's word), a length on one. */
const A_TYPES: TypeSetting[] = [
  { key: 'CASE_STUDY', label: 'Case study chat', optional: false, default_length_minutes: 90 },
  { key: 'PHONE_SCREEN', label: 'Screening CALL by Zoom', optional: false },
  { key: 'FINAL', label: 'Final', optional: false },
  { key: 'CULTURE_FIT', label: 'Culture Fit', optional: false },
];
const A_WORDS = ['Case study chat', 'Screening CALL by Zoom', 'Final', 'Culture fit'];

/** Every request the page sends to the TalentFlow API, in order. */
function requestsOf(page: Page): Request[] {
  const out: Request[] = [];
  page.on('request', (r) => { if (/\/v1\//.test(new URL(r.url()).pathname) && r.method() !== 'OPTIONS') out.push(r); });
  return out;
}
const pathOf = (r: Request) => new URL(r.url()).pathname.slice(new URL(r.url()).pathname.indexOf('/v1/'));
const count = (rs: Request[], test: (r: Request) => boolean) => rs.filter(test).length;
const isOptionsOf = (id: string) => (r: Request) => r.method() === 'GET' && pathOf(r) === OPTIONS(id);
const isConfig = (r: Request) => pathOf(r).startsWith('/v1/config');
const isRoleOptions = (r: Request) => pathOf(r) === '/v1/roles/options';
const isPeople = (r: Request) => pathOf(r) === '/v1/panel-members';

async function asRecruiter(fx: Fx, who: Who = WHO.recruiterA): Promise<void> {
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, who);
}
async function openAt(page: Page, id: string, query = '?tab=interviews'): Promise<void> {
  await page.goto(`/hire/candidates/${id}${query}`);
  await expect(personHeader(page).or(main(page).getByText(IW.notFound, { exact: true })).first()).toBeVisible();
}
async function onTab(fx: Fx, list: Iv[], query = '?tab=interviews', id = BONGANI): Promise<void> {
  fx.sched!.set(id, list, { done: 0, total: 2 });
  await asRecruiter(fx);
  await openAt(fx.page, id, query);
  await interviewsDrawn(fx.page);
}
async function press(d: Locator, name: string = SW.schedule): Promise<void> {
  await mainButton(d, name).click();
  await quiet(d.page());
}
const failedState = (d: Locator) => d.getByText(SW.choicesFailed, { exact: true });

export function pageTests(): void {
  // ================================================================ AC-7
  test.describe('NH-348 AC-7 One read on opening (page)', () => {
    test.beforeEach(noBackendOnly);

    test('AC-7 Opening Schedule and Reschedule sends exactly one options read for that candidate and one people read with no query; no /v1/config read and no extra /v1/roles/options read; no request carries a company', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      const errors = watchErrors(page);
      const reqs = requestsOf(page);
      await onTab(fx, [bookedIv('iv-1', sast(24, 10), { type: 'PHONE_SCREEN' })], '?tab=interviews&interview=iv-1');
      await quiet(page);
      for (const [label, open, title] of [
        ['Schedule', () => openSchedule(page), SW.schedule],
        ['Reschedule', () => openReschedule(page, 'PHONE_SCREEN'), 'Reschedule the phone screen interview'],
      ] as const) {
        const before = reqs.length;
        const roleOptionsBefore = count(reqs, isRoleOptions);
        const d = await open();
        await expect(field(d, SW.type)).toBeVisible();
        await quiet(page);
        const mine = reqs.slice(before);
        expect.soft(count(mine, isOptionsOf(BONGANI)), `${label}: one options read for Bongani`).toBe(1);
        expect.soft(mine.filter((r) => /interview-options/.test(pathOf(r))).map((r) => r.url().replace(/^.*\/v1\//, '/v1/')), `${label}: the options read has no query`).toEqual([OPTIONS(BONGANI)]);
        expect.soft(mine.filter(isPeople).map((r) => new URL(r.url()).search), `${label}: one people read, no query`).toEqual(['']);
        expect.soft(count(mine, isConfig), `${label}: no /v1/config read`).toBe(0);
        expect.soft(count(reqs, isRoleOptions) - roleOptionsBefore, `${label}: no extra /v1/roles/options read`).toBe(0);
        for (const r of mine) {
          const text = `${r.url()} ${JSON.stringify(r.headers())} ${r.postData() ?? ''}`;
          expect.soft(Object.values(COMPANY_ID).filter((id) => text.includes(id)), `${label}: ${pathOf(r)} carries no company`).toEqual([]);
          expect.soft(/tenant/i.test(`${r.url()} ${Object.keys(r.headers()).join(' ')}`), `${label}: ${pathOf(r)} names no tenant`).toBe(false);
        }
        await d.locator('.pp-drawer__footer').getByRole('button', { name: SW.cancel, exact: true }).click();
        await expect(drawerOf(page, title)).toBeHidden();
      }
      expect(errors).toEqual([]);
    });

    test('AC-7 Company B\'s drawer on B\'s candidate shows B\'s types and B\'s panel size', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      modules!.answers.B = ['onboarding', 'recruitment'];
      sched!.types.A = A_TYPES;
      sched!.panelConfig.A = { panelSize: sizes(3) };
      sched!.types.B = [{ key: 'DISPATCH_RIDE', label: 'Dispatch ride along', optional: false }, { key: 'FINAL', label: 'Final B round', optional: false }];
      sched!.panelConfig.B = { panelSize: sizes(1) };
      sched!.set(B_CAND, []);
      await enter(page, signIn, cognito, modules, hire, WHO.recruiterB);
      await openAt(page, B_CAND);
      await interviewsDrawn(page);
      const d = await openSchedule(page);
      expect((await selectOptions(d, SW.type)).map((o) => o.text), 'B\'s own types').toEqual(['Dispatch ride along', 'Final B round']);
      await choosePeople(d, PEOPLE_B.map((p) => p.name));
      const writes = sched!.writes.length;
      await fillBooking(d, { type: 'Dispatch ride along', date: '24 Nov 2026', time: '10:00', length: '1 hour', where: 'In person', place: 'Depot' });
      await press(d);
      expect(await errorOf(fieldBox(d, SW.panel)), 'B\'s size (1)').toBe(panelMax(1));
      expect(sched!.writes.length, 'no request').toBe(writes);
    });

    test('AC-7 An options answer for an earlier opening that comes back late draws nothing: the drawer keeps the new opening\'s types and size', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      const OLD = [{ key: 'PHONE_SCREEN', label: 'Zz old screening', optional: false }];
      const NEW = [{ key: 'TECHNICAL', label: 'New tech chat', optional: false }];
      sched!.types.A = OLD;
      sched!.panelConfig.A = { panelSize: sizes(4) };
      await onTab(fx, []);
      sched!.refuse({ kind: 'options', hold: true });
      await main(page).getByRole('button', { name: SW.schedule, exact: true }).click();
      await expect.poll(() => sched!.heldCount, { message: 'the first opening\'s options read is held' }).toBe(1);
      await drawerOf(page).locator('.pp-drawer__footer').getByRole('button', { name: SW.cancel, exact: true }).click();
      await expect(drawerOf(page)).toBeHidden();
      sched!.types.A = NEW;
      sched!.panelConfig.A = { panelSize: sizes(1) };
      const d = await openSchedule(page);
      expect((await selectOptions(d, SW.type)).map((o) => o.text), 'the new opening draws its own answer').toEqual(['New tech chat']);
      // The held answer is worked out when it is let go: put the old settings back so it carries them.
      sched!.types.A = OLD;
      sched!.panelConfig.A = { panelSize: sizes(4) };
      sched!.release();
      await quiet(page);
      await page.waitForTimeout(500);
      expect((await selectOptions(d, SW.type)).map((o) => o.text), 'the late answer draws nothing').toEqual(['New tech chat']);
      await choosePeople(d, PEOPLE_A.slice(0, 2).map((p) => p.name));
      const writes = sched!.writes.length;
      await fillBooking(d, { type: 'New tech chat', date: '24 Nov 2026', time: '10:00', length: '1 hour', where: 'In person', place: 'Boardroom 4' });
      await press(d);
      expect(await errorOf(fieldBox(d, SW.panel)), 'the new size (1), not the late answer\'s (4)').toBe(panelMax(1));
      expect(sched!.writes.length, 'no request').toBe(writes);
    });

    test('AC-7 A signs out with the drawer open; B signs in in the same tab with no reload: no A type and no A size shows at any moment, also when A\'s options answer arrives late', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      modules!.answers.B = ['onboarding', 'recruitment'];
      sched!.types.A = [{ key: 'PHONE_SCREEN', label: 'Zz A-only screening', optional: false }, { key: 'TECHNICAL', label: 'Zz A-only tech', optional: false }];
      sched!.panelConfig.A = { panelSize: sizes(4) };
      sched!.types.B = [{ key: 'DISPATCH_RIDE', label: 'Dispatch ride along', optional: false }];
      sched!.panelConfig.B = { panelSize: sizes(1) };
      sched!.set(B_CAND, []);
      await onTab(fx, []);
      sched!.refuse({ kind: 'options', hold: true });
      await page.locator('main').getByRole('button', { name: SW.schedule, exact: true }).click();
      await expect.poll(() => sched!.heldCount, { message: 'A\'s options read is held' }).toBe(1);
      await avatarButton(page).dispatchEvent('click');
      await page.getByRole('menuitem', { name: 'Sign out', exact: true }).dispatchEvent('click');
      await expect(page).toHaveURL(/\/sign-in/);
      await page.evaluate((words) => {
        const seen: string[] = [];
        (window as unknown as { __seenA: string[] }).__seenA = seen;
        const look = () => {
          const all = `${document.documentElement.outerHTML} ${[...document.querySelectorAll('option, select, input')].map((x) => (x as HTMLInputElement).value ?? '').join(' ')}`;
          for (const w of words) if (all.includes(w)) seen.push(`${w} at ${location.pathname}`);
        };
        new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
        look();
      }, ['Zz A-only', panelMax(4)]);
      const seenA = () => page.evaluate(() => (window as unknown as { __seenA?: string[] }).__seenA ?? ['the watcher is gone: the page was loaded again']);
      const who = WHO.recruiterB;
      if (cognito!.subOf(who.email) === undefined) cognito!.addAccount(who);
      modules!.assign(who.email, who.company);
      hire!.assign(who);
      await signIn.signInAs(who);
      await expect(page).toHaveURL(who.lands!);
      await inApp(page, `/hire/candidates/${B_CAND}?tab=interviews`);
      await interviewsDrawn(page);
      const d = await openSchedule(page);
      sched!.release();
      await quiet(page);
      expect((await selectOptions(d, SW.type)).map((o) => o.text), 'B\'s types only').toEqual(['Dispatch ride along']);
      await choosePeople(d, PEOPLE_B.map((p) => p.name));
      await fillBooking(d, { type: 'Dispatch ride along', date: '24 Nov 2026', time: '10:00', length: '1 hour', where: 'In person', place: 'Depot' });
      await press(d);
      expect(await errorOf(fieldBox(d, SW.panel)), 'B\'s size, not A\'s').toBe(panelMax(1));
      await quiet(page);
      expect(await seenA(), 'nothing of A at any moment').toEqual([]);
    });
    // lock check round 1, fix 3: the re-reads after a refusal are late answers too. A drawer that draws a re-read's answer after it moved on
    // (no run check on the re-read) would draw A's types or size in B's drawer.
    for (const why of ['400 INVALID_FIELD panel', '409 GUEST_EMAIL_OFF'] as const) {
      test(`AC-7 The options re-read after ${why} is held; A signs out, B signs in in the same tab with no reload and opens the drawer; the held A answer is let go: no A type and no A size shows at any moment`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
        const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
        modules!.answers.B = ['onboarding', 'recruitment'];
        const panelCase = why.startsWith('400');
        sched!.types.A = [{ key: 'PHONE_SCREEN', label: 'Zz A-only screening', optional: false }, { key: 'TECHNICAL', label: 'Zz A-only tech', optional: false }];
        sched!.panelConfig.A = panelCase ? { panelSize: sizes(3) } : { panelSize: sizes(3), interview_emails: 'ON' };
        sched!.types.B = [{ key: 'DISPATCH_RIDE', label: 'Dispatch ride along', optional: false }];
        sched!.panelConfig.B = { panelSize: sizes(1) };
        sched!.set(B_CAND, []);
        await onTab(fx, []);
        const a = await openSchedule(page);
        await fillBooking(a, {
          type: 'Zz A-only tech', date: '24 Nov 2026', time: '10:00', length: '1 hour', where: 'In person', place: 'Depot',
          people: PEOPLE_A.slice(0, 3).map((p) => p.name), ...(panelCase ? {} : { guest: 'guest.person@outside.co.za' }),
        });
        sched!.panelConfig.A = panelCase ? { panelSize: sizes(2) } : { panelSize: sizes(3), interview_emails: 'OFF' };
        sched!.refuse({ kind: 'options', hold: true });
        await press(a);
        await expect.poll(() => sched!.heldCount, { message: `A's options re-read after ${why} is held` }).toBe(1);
        expect(sched!.writes.at(-1)!.status, `the server answered ${why}`).toBe(panelCase ? 400 : 409);
        await avatarButton(page).dispatchEvent('click');
        await page.getByRole('menuitem', { name: 'Sign out', exact: true }).dispatchEvent('click');
        await expect(page).toHaveURL(/\/sign-in/);
        await page.evaluate((words) => {
          const seen: string[] = [];
          (window as unknown as { __seenA: string[] }).__seenA = seen;
          const look = () => {
            const all = `${document.documentElement.outerHTML} ${[...document.querySelectorAll('option, select, input')].map((x) => (x as HTMLInputElement).value ?? '').join(' ')}`;
            for (const w of words) if (all.includes(w)) seen.push(`${w} at ${location.pathname}`);
          };
          new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
          look();
        }, ['Zz A-only', panelMax(2), panelMax(3)]);
        const seenA = () => page.evaluate(() => (window as unknown as { __seenA?: string[] }).__seenA ?? ['the watcher is gone: the page was loaded again']);
        const who = WHO.recruiterB;
        if (cognito!.subOf(who.email) === undefined) cognito!.addAccount(who);
        modules!.assign(who.email, who.company);
        hire!.assign(who);
        await signIn.signInAs(who);
        await expect(page).toHaveURL(who.lands!);
        await inApp(page, `/hire/candidates/${B_CAND}?tab=interviews`);
        await interviewsDrawn(page);
        const d = await openSchedule(page);
        expect((await selectOptions(d, SW.type)).map((o) => o.text), 'B\'s types').toEqual(['Dispatch ride along']);
        sched!.release();
        await quiet(page);
        await page.waitForTimeout(500);
        expect((await selectOptions(d, SW.type)).map((o) => o.text), 'B\'s types only, after A\'s late answer').toEqual(['Dispatch ride along']);
        await choosePeople(d, PEOPLE_B.map((p) => p.name));
        await fillBooking(d, { type: 'Dispatch ride along', date: '24 Nov 2026', time: '10:00', length: '1 hour', where: 'In person', place: 'Depot' });
        await press(d);
        expect(await errorOf(fieldBox(d, SW.panel)), 'B\'s size, not A\'s').toBe(panelMax(1));
        await quiet(page);
        expect(await seenA(), 'nothing of A at any moment').toEqual([]);
      });

      test(`AC-7 The options re-read after ${why} is held; the drawer is closed and opened again; the held answer is let go: the new opening's types and size stay`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
        const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
        const panelCase = why.startsWith('400');
        const OLD = [{ key: 'PHONE_SCREEN', label: 'Zz old screening', optional: false }, { key: 'TECHNICAL', label: 'Zz old tech', optional: false }];
        const NEW = [{ key: 'FINAL', label: 'New final chat', optional: false }];
        sched!.types.A = OLD;
        sched!.panelConfig.A = panelCase ? { panelSize: sizes(3) } : { panelSize: sizes(3), interview_emails: 'ON' };
        await onTab(fx, []);
        const a = await openSchedule(page);
        await fillBooking(a, {
          type: 'Zz old tech', date: '24 Nov 2026', time: '10:00', length: '1 hour', where: 'In person', place: 'Depot',
          people: PEOPLE_A.slice(0, 3).map((p) => p.name), ...(panelCase ? {} : { guest: 'guest.person@outside.co.za' }),
        });
        const OLD_CONFIG = panelCase ? { panelSize: sizes(2) } : { panelSize: sizes(3), interview_emails: 'OFF' };
        sched!.panelConfig.A = OLD_CONFIG;
        sched!.refuse({ kind: 'options', hold: true });
        await press(a);
        await expect.poll(() => sched!.heldCount, { message: `the options re-read after ${why} is held` }).toBe(1);
        expect(sched!.writes.at(-1)!.status, `the server answered ${why}`).toBe(panelCase ? 400 : 409);
        await a.locator('.pp-drawer__footer').getByRole('button', { name: SW.cancel, exact: true }).click();
        await expect(drawerOf(page)).toBeHidden();
        sched!.types.A = NEW;
        sched!.panelConfig.A = { panelSize: sizes(1) };
        const d = await openSchedule(page);
        expect((await selectOptions(d, SW.type)).map((o) => o.text), 'the new opening draws its own answer').toEqual(['New final chat']);
        // The held answer is worked out when it is let go: put the old settings back so it carries them.
        sched!.types.A = OLD;
        sched!.panelConfig.A = OLD_CONFIG;
        sched!.release();
        await quiet(page);
        await page.waitForTimeout(500);
        expect((await selectOptions(d, SW.type)).map((o) => o.text), 'the late re-read draws nothing').toEqual(['New final chat']);
        const writes = sched!.writes.length;
        await fillBooking(d, { type: 'New final chat', date: '24 Nov 2026', time: '10:00', length: '1 hour', where: 'In person', place: 'Depot', people: PEOPLE_A.slice(0, 2).map((p) => p.name) });
        await press(d);
        expect(await errorOf(fieldBox(d, SW.panel)), 'the new size (1), not the late answer\'s').toBe(panelMax(1));
        expect(sched!.writes.length, 'no request').toBe(writes);
      });
    }
  });

  // ================================================================ AC-8
  test.describe('NH-348 AC-8 The answer drives the drawer (page)', () => {
    test.beforeEach(noBackendOnly);

    test('AC-8 Type options follow `types`: the answer\'s order, a company name as saved, a null name as today\'s word, a booked type disabled; a length fills from default_length_minutes and stays unset without one', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      sched!.types.A = A_TYPES;
      await onTab(fx, [bookedIv('iv-1', sast(24, 10), { type: 'FINAL' })]);
      const d = await openSchedule(page);
      expect(await selectOptions(d, SW.type), 'order, names, booked one off').toEqual(A_WORDS.map((text) => ({ text, disabled: text === 'Final' })));
      await pick(d, SW.type, 'Case study chat');
      expect(await selected(d, SW.length), 'a saved length fills the length').toBe('1 hour 30 minutes');
      await d.locator('.pp-drawer__footer').getByRole('button', { name: SW.cancel, exact: true }).click();
      const e = await openSchedule(page);
      await pick(e, SW.type, 'Screening CALL by Zoom');
      expect(await selected(e, SW.length), 'no saved length: unset').toBe('');
      const dflt = await (async () => { sched!.types.A = null; await e.locator('.pp-drawer__footer').getByRole('button', { name: SW.cancel, exact: true }).click(); return openSchedule(page); })();
      expect((await selectOptions(dflt, SW.type)).map((o) => o.text), 'the built-in list: today\'s words').toEqual(['Phone screen', 'Technical', 'Behavioral', 'Culture fit', 'Final']);
    });

    test('AC-8 panel_size 2 refuses a third person with "Choose up to 2 people" before any request, even when the record\'s own options say 4', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      hire!.world.options.A.panel_size_by_level = sizes(4);
      sched!.panelConfig.A = { panelSize: sizes(2) };
      await onTab(fx, []);
      const d = await openSchedule(page);
      await fillBooking(d, { type: 'Technical', date: '24 Nov 2026', time: '10:00', length: '1 hour', where: 'In person', place: 'Depot', people: PEOPLE_A.slice(0, 3).map((p) => p.name) });
      const writes = sched!.writes.length;
      await press(d);
      expect(await errorOf(fieldBox(d, SW.panel))).toBe(panelMax(2));
      expect(sched!.writes.length, 'no request').toBe(writes);
      await d.locator('.pp-drawer__footer').getByRole('button', { name: SW.cancel, exact: true }).click();
      await expect(anyDrawer(page)).toHaveCount(0);
      const e = await openSchedule(page);
      await fillBooking(e, { type: 'Technical', date: '24 Nov 2026', time: '10:00', length: '1 hour', where: 'In person', place: 'Depot', people: PEOPLE_A.slice(0, 2).map((p) => p.name) });
      await press(e);
      await expect(e).toBeHidden();
      expect((sched!.writes.at(-1)!.body as { panel: string[] }).panel.length, 'two people booked').toBe(2);
    });

    test('AC-8 The guest field follows guest_allowed and interview_emails, and the W-3 line follows both switches, as today', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      const cases = [
        [{ interview_emails: 'ON' }, true, false], [{ interview_emails: 'ON', guestAllowed: false }, false, false], [{ interview_emails: 'OFF' }, false, false],
        [{ interview_emails: 'ON', candidate_interview_emails: 'ON' }, true, true],
      ] as const;
      await onTab(fx, []);
      for (const [pc, guestShown, w3Shown] of cases) {
        sched!.panelConfig.A = { ...pc };
        const d = await openSchedule(page);
        await expect(field(d, SW.type)).toBeVisible();
        await expect(field(d, SW.guest), `${JSON.stringify(pc)}: guest field`).toHaveCount(guestShown ? 1 : 0);
        await expect(d.getByText(w3('Bongani', false), { exact: true }), `${JSON.stringify(pc)}: W-3 line`).toHaveCount(w3Shown ? 1 : 0);
        await d.locator('.pp-drawer__footer').getByRole('button', { name: SW.cancel, exact: true }).click();
        await expect(anyDrawer(page)).toHaveCount(0);
      }
    });
  });

  // ================================================================ AC-9
  test.describe('NH-348 AC-9 Wrong or failed answer (page)', () => {
    test.beforeEach(noBackendOnly);
    const BAD: Array<[string, { status?: number; body?: unknown; abort?: boolean }]> = [
      ['no answer', { abort: true }], ['403', { status: 403, body: { error: 'Forbidden' } }], ['404', { status: 404, body: { error: 'Not found' } }],
      ['500', { status: 500, body: { error: 'Internal error' } }],
      ['types not a list', { status: 200, body: { types: 'PHONE_SCREEN', panel_size: 3, guest_allowed: true, interview_emails: 'OFF', candidate_interview_emails: 'OFF' } }],
      ['panel_size 0', { status: 200, body: { types: [{ key: 'TECHNICAL', label: null }], panel_size: 0, guest_allowed: true, interview_emails: 'OFF', candidate_interview_emails: 'OFF' } }],
      ['panel_size "3"', { status: 200, body: { types: [{ key: 'TECHNICAL', label: null }], panel_size: '3', guest_allowed: true, interview_emails: 'OFF', candidate_interview_emails: 'OFF' } }],
    ];
    for (const [label, refusal] of BAD) {
      test(`AC-9 ${label}: the drawer shows its failure state and "Try again"; no booking is possible; "Try again" makes one new options read and the drawer works`, async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
        const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
        await onTab(fx, []);
        sched!.refuse({ kind: 'options', ...refusal });
        const d = await openSchedule(page);
        await expect(failedState(d)).toBeVisible();
        await expect(field(d, SW.type), 'no fields').toHaveCount(0);
        await expect(mainButton(d)).toBeDisabled();
        await mainButton(d).click({ force: true }).catch(() => undefined);
        await quiet(page);
        expect(sched!.writes, 'no booking request').toEqual([]);
        const reads = sched!.of('options').length;
        await d.getByRole('button', { name: SW.tryAgain, exact: true }).click();
        await expect(field(d, SW.type)).toBeVisible();
        await quiet(page);
        expect(sched!.of('options').length - reads, 'one new options read').toBe(1);
        expect((await selectOptions(d, SW.type)).map((o) => o.text)).toEqual(['Phone screen', 'Technical', 'Behavioral', 'Culture fit', 'Final']);
      });
    }

    test('AC-9 A type without a non-empty string key is left out; the rest show', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      await onTab(fx, []);
      sched!.refuse({ kind: 'options', status: 200, body: { types: [{ key: '', label: 'Empty' }, { label: 'No key' }, { key: 7, label: 'Number' }, { key: 'TECHNICAL', label: null }, { key: 'CASE_STUDY', label: 'Case study chat' }], panel_size: 2, guest_allowed: true, interview_emails: 'OFF', candidate_interview_emails: 'OFF' } });
      const d = await openSchedule(page);
      expect((await selectOptions(d, SW.type)).map((o) => o.text)).toEqual(['Technical', 'Case study chat']);
    });
  });

  // ================================================================ AC-10
  test.describe('NH-348 AC-10 Re-reads (page)', () => {
    test.beforeEach(noBackendOnly);

    test('AC-10 409 GUEST_EMAIL_OFF makes one options read (no /v1/config read) and the guest field goes when the switch is now off', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      const reqs = requestsOf(page);
      sched!.panelConfig.A = { interview_emails: 'ON' };
      await onTab(fx, []);
      const d = await openSchedule(page);
      await fillBooking(d, { type: 'Technical', date: '24 Nov 2026', time: '10:00', length: '1 hour', where: 'In person', place: 'Depot', people: [PEOPLE_A[0]!.name], guest: 'guest.person@outside.co.za' });
      sched!.panelConfig.A = { interview_emails: 'OFF' };
      const reads = sched!.of('options').length;
      const configs = count(reqs, isConfig);
      await press(d);
      expect(sched!.writes.at(-1)!.status).toBe(409);
      await expect(d.getByText(SW.saveFail, { exact: true })).toBeVisible();
      expect(sched!.of('options').length - reads, 'one options read').toBe(1);
      expect(count(reqs, isConfig) - configs, 'no /v1/config read').toBe(0);
      await expect(field(d, SW.guest), 'the guest field goes').toHaveCount(0);
    });

    test('AC-10 400 INVALID_FIELD panel makes one people read and one options read, and the new size shows in the panel message', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      sched!.panelConfig.A = { panelSize: sizes(3) };
      await onTab(fx, []);
      const d = await openSchedule(page);
      await fillBooking(d, { type: 'Technical', date: '24 Nov 2026', time: '10:00', length: '1 hour', where: 'In person', place: 'Depot', people: PEOPLE_A.slice(0, 3).map((p) => p.name) });
      sched!.panelConfig.A = { panelSize: sizes(2) };
      const [opts, people] = [sched!.of('options').length, sched!.of('people').length];
      await press(d);
      expect(sched!.writes.at(-1)!.body && (sched!.writes.at(-1)!.status), 'the server refused the panel').toBe(400);
      expect(sched!.of('people').length - people, 'one people read').toBe(1);
      expect(sched!.of('options').length - opts, 'one options read').toBe(1);
      const writes = sched!.writes.length;
      await press(d);
      expect(await errorOf(fieldBox(d, SW.panel)), 'the new size shows').toBe(panelMax(2));
      expect(sched!.writes.length, 'and no request was sent for it').toBe(writes);
    });
  });

  // ================================================================ AC-11
  test.describe('NH-348 AC-11 Type names on the tab and the title (page)', () => {
    test.beforeEach(noBackendOnly);

    test('AC-11 type_label "Screening call" shows on the Interviews tab and in the reschedule title as saved; type_label null shows today\'s words; nothing else on the tab changes', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      const named = bookedIv('iv-n', sast(24, 10), { type: 'PHONE_SCREEN', type_label: 'Screening call' });
      const plain = bookedIv('iv-p', sast(25, 10), { type: 'PHONE_SCREEN', status: 'SCHEDULED', type_label: null });
      const plainRows = async () => { sched!.set(BONGANI, [{ ...named, type_label: null }, plain], { done: 0, total: 2 }); };
      // Today's rows with no label, for the "nothing else changes" comparison.
      await plainRows();
      await asRecruiter(fx);
      await openAt(page, BONGANI, '?tab=interviews&interview=iv-n');
      await interviewsDrawn(page);
      const today = await readRows(page);
      expect(today[0]!.text, 'no label: today\'s words').toContain('Phone screen');
      sched!.set(BONGANI, [named, plain], { done: 0, total: 2 });
      await page.reload();
      await interviewsDrawn(page);
      const rows = await readRows(page);
      expect(rows[0]!.text, 'the row shows the company name').toContain('Screening call');
      expect(rows[0]!.text.includes('Phone screen'), 'and not the key words').toBe(false);
      expect(rows[0]!.text.replace('Screening call', 'Phone screen'), 'nothing else on the row changes').toBe(today[0]!.text);
      expect(rows[1]!.text, 'the null one keeps today\'s words').toBe(today[1]!.text);
      expect((await readChosen(page)).title, 'the chosen interview\'s title').toBe('Screening call');
      await rescheduleButton(page).click();
      const d = drawerOf(page, 'Reschedule the Screening call interview');
      await expect(d, 'the W-5 title with the name as saved').toBeVisible();
      await d.locator('.pp-drawer__footer').getByRole('button', { name: SW.cancel, exact: true }).click();
      await page.goto(`/hire/candidates/${BONGANI}?tab=interviews&interview=iv-p`);
      await interviewsDrawn(page);
      await expect.poll(async () => (await readRows(page)).findIndex((r) => r.selected)).toBe(1);
      await rescheduleButton(page).click();
      await expect(drawerOf(page, 'Reschedule the phone screen interview'), 'null: today\'s title').toBeVisible();
    });
  });

  // ================================================================ AC-12
  test.describe('NH-348 AC-12 Phone (page)', () => {
    test.beforeEach(noBackendOnly);

    test('AC-12 With a 40-character company name in the type list and the reschedule title, every field and the main button are visible, not under the top bar, and nothing scrolls sideways (390 and 1280)', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      expect([LONG.length, LONG2.length]).toEqual([40, 40]);
      sched!.types.A = [{ key: 'LEADERSHIP', label: LONG, optional: false }, { key: 'CULTURE_FIT', label: LONG2, optional: false }, ...DEFAULT_TYPES.filter((t) => t.key !== 'CULTURE_FIT')];
      sched!.panelConfig.A = { interview_emails: 'ON' };
      await onTab(fx, [bookedIv('iv-l', sast(24, 10), { type: 'CULTURE_FIT', type_label: LONG2 })], '?tab=interviews&interview=iv-l');
      for (const [open, button] of [[() => openSchedule(page), SW.schedule], [async () => { await rescheduleButton(page).click(); const d = drawerOf(page, `Reschedule the ${LONG2} interview`); await expect(d).toBeVisible(); await expect(field(d, SW.panel)).toBeVisible(); return d; }, SW.reschedule]] as const) {
        const d = await open();
        if (button === SW.schedule) await pick(d, SW.type, LONG);
        await page.waitForTimeout(600); // the drawer's slide-in
        const problems = await d.evaluate(async (drawer) => {
          const out: string[] = [];
          const width = document.documentElement.clientWidth;
          const targets = [
            drawer.querySelector<HTMLElement>('.pp-drawer__title')!,
            ...drawer.querySelectorAll<HTMLElement>('.pp-field__label, .pp-drawer__body select, .pp-drawer__body input:not([type="radio"]), .pp-drawer__footer button'),
          ].filter(Boolean);
          for (const el of targets) {
            el.scrollIntoView({ block: 'center', inline: 'nearest' });
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            const r = el.getBoundingClientRect();
            const name = `${el.tagName.toLowerCase()} "${(el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 30)}"`;
            if (r.width === 0 || r.height === 0) continue;
            if (r.left < -1 || r.right > width + 1) out.push(`${name} is cut off sideways`);
            if (r.top < 0 || r.bottom > innerHeight + 1) out.push(`${name} is off screen`);
            const bar = document.querySelector('pp-top-navigation');
            const b = bar?.getBoundingClientRect();
            if (b && b.height && r.top < b.bottom && r.bottom > b.top) { const top = document.elementFromPoint(r.left + r.width / 2, Math.max(r.top + 2, b.top + 1)); if (top && bar!.contains(top)) out.push(`${name} is under the top bar`); }
          }
          if (document.documentElement.scrollWidth > width + 1) out.push(`the page scrolls sideways (${document.documentElement.scrollWidth})`);
          const body = drawer.querySelector('.pp-drawer__body');
          if (body && body.scrollWidth > body.clientWidth + 1) out.push('the drawer body scrolls sideways');
          const title = drawer.querySelector<HTMLElement>('.pp-drawer__title');
          if (title && title.scrollWidth > title.clientWidth + 1) out.push('the title is cut off');
          return out;
        });
        expect(problems, `${button}: every field and button visible`).toEqual([]);
        await expect(mainButton(d, button)).toBeInViewport();
        await d.locator('.pp-drawer__footer').getByRole('button', { name: SW.cancel, exact: true }).click();
        await expect(anyDrawer(page)).toHaveCount(0);
      }
    });
  });

  // ================================================================ AC-13 pepla-dev
  test.describe('NH-348 AC-13 on pepla-dev', () => {
    test('AC-13 @pepla-dev company A\'s Recruiter gets 200 with the S2 keys for the seeded A candidate; the walk company\'s Recruiter gets 404 (company B walk on pepla-dev)', async ({ page }, testInfo) => {
      test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers this in AC-1 and AC-3.');
      test.skip(testInfo.project.name !== 'desktop-1280', 'pepla-dev: once, at one width.');
      test.setTimeout(2 * 60_000);
      const env = (k: string) => process.env[k] ?? '';
      const ids = JSON.parse(readFileSync(join(REPO, 'pepla-web', 'e2e', 'acceptance', 'support', 'int-01', 'dev-ids.json'), 'utf8')) as Record<string, string>;
      const { devEnv } = await import('../ten-02/dev');
      const { region, clientId } = devEnv();
      const appEnv = readFileSync(join(REPO, 'pepla-web', 'src', 'environments', 'environment.ts'), 'utf8');
      const tfApi = (/talentFlowApiUrl\s*:\s*['"`]([^'"`]+)['"`]/.exec(appEnv)?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
      expect(tfApi, 'pepla-web\'s talentFlowApiUrl points at pepla-dev\'s TalentFlow API').toMatch(/^https:\/\/[^/]+\.execute-api\./);
      const token = async (p: string) => {
        const l = { email: env(`${p}_EMAIL`), password: env(`${p}_PASSWORD`) };
        expect(l.email && l.password, `the ${p} test login is set`).toBeTruthy();
        const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
          headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
          data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: l.email, PASSWORD: l.password } }),
        });
        expect(r.status(), `${p} signs in at Cognito`).toBe(200);
        return ((await r.json()) as any).AuthenticationResult.IdToken as string;
      };
      const path = `${tfApi}${OPTIONS(encodeURIComponent(ids['candidate']!))}`;
      const a = await page.request.get(path, { headers: { Authorization: `Bearer ${await token('E2E_HR')}` } });
      const text = await a.text();
      expect(a.status(), `A's Recruiter: 200 (${text.slice(0, 200)})`).toBe(200);
      const body = JSON.parse(text);
      expect.soft(Object.keys(body).sort(), 'exactly the S2 keys').toEqual(['candidate_interview_emails', 'guest_allowed', 'interview_emails', 'panel_size', 'types']);
      expect.soft(Array.isArray(body.types) && body.types.length > 0 && body.types.every((t: any) => typeof t.key === 'string' && 'label' in t), 'a list of types with key and label').toBe(true);
      expect.soft(Number.isInteger(body.panel_size) && body.panel_size >= 1, 'a whole panel size').toBe(true);
      const b = await page.request.get(path, { headers: { Authorization: `Bearer ${await token('E2E_HR_B')}` } });
      expect.soft(b.status(), `the walk company's Recruiter: 404 (${(await b.text()).slice(0, 200)})`).toBe(404);
    });
  });
}
