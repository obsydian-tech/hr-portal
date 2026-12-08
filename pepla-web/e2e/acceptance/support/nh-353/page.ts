import type { Locator, Page } from '@playwright/test';
import { ON_DEV, avatarButton, type SignInPage } from '../fixtures';
import type { CognitoFake } from '../cognito-fake';
import type { ModulesFake } from '../mod-02/modules-fake';
import { WHO, enter, iso, quiet, type HireFake, type Who } from '../rec-ui/harness';
import { personHeader, type RecordFake } from '../rec-ui-02/record';
import type { EventsFake } from '../rec-ui-02/notes';
import { IW, inApp, interviewsDrawn, person, readRows, rowsOf, type InterviewsFake, type Iv } from '../int-ui/interviews';
import {
  PEOPLE_A, PEOPLE_B, SW, allowedWords, anyDrawer, bookedIv, cancelButton, drawerOf, expect, field, main, mainButton, rescheduleButton, test, wordsIn,
  type ScheduleFake,
} from '../int-ui/schedule';

/**
 * NH-353 page criteria (AC-1 to AC-7). Called from nh-353.spec.ts. They run at 1280 and 390 wide against the INT-UI fakes
 * (support/int-ui/schedule.ts and support/int-ui/interviews.ts as their latest locks left them). The interviews fake builds each row over
 * api/openapi.yaml's InterviewList item, so `type_label` is always sent (null unless a test sets it), as the contract requires.
 * Page time is 19 Nov 2026 10:00 in Johannesburg, as INT-UI-02's.
 *
 * The drawer's read-only "Interview type" field shows the interview's `type_label` exactly as saved when the list gave one, else
 * today's type words; the title takes the name from the same value (D-353.1).
 */

type Fx = {
  page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null; record: RecordFake | null;
  events: EventsFake | null; interviews: InterviewsFake | null; sched: ScheduleFake | null;
};
const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
const BONGANI = 'cand-bongani';
const B_CAND = 'cand-b2';
const LINE = 'Bongani Mthembu · Fleet controller';
const sast = (day: number, hh: number, mm = 0) => iso(Date.UTC(2026, 10, day, hh - 2, mm));
const BAD_WORDS = /\b(null|undefined|NaN)\b|Invalid Date|\[object Object\]|⟦/;
const NAME = 'Screening call';
const CAPS = 'Tech Deep Dive';
const LONG = 'Leadership and culture conversation pt 2'; // 40 characters (NH-348 AC-12's name)
/** The built-in words the page uses today (interview-words.ts typeWords). */
const TODAY_WORDS = ['Phone screen', 'Technical', 'Behavioral', 'Culture fit', 'Final'];

async function asRecruiter(fx: Fx, who: Who = WHO.recruiterA): Promise<void> {
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, who);
}
async function openAt(page: Page, id: string, query = '?tab=interviews'): Promise<void> {
  await page.goto(`/hire/candidates/${id}${query}`);
  await expect(personHeader(page).or(main(page).getByText(IW.notFound, { exact: true })).first()).toBeVisible();
}
async function onTab(fx: Fx, list: Iv[], query: string, id = BONGANI): Promise<void> {
  fx.sched!.set(id, list, { done: 0, total: 2 });
  await asRecruiter(fx);
  await openAt(fx.page, id, query);
  await interviewsDrawn(fx.page);
}
/** Selects interview `id` on Bongani's tab (by address, as NH-348 AC-11 does) and waits until row `index` is the chosen one. */
async function choose(page: Page, id: string, index: number, cand = BONGANI): Promise<void> {
  await page.goto(`/hire/candidates/${cand}?tab=interviews&interview=${id}`);
  await interviewsDrawn(page);
  await expect.poll(async () => (await readRows(page)).findIndex((r) => r.selected)).toBe(index);
}
/** Chooses row `index` by clicking it, without loading the page again (so nothing the page keeps is reset). */
async function clickRow(page: Page, index: number): Promise<void> {
  await rowsOf(page).nth(index).click();
  await expect.poll(async () => (await readRows(page)).findIndex((r) => r.selected)).toBe(index);
}
/** Opens Reschedule on the chosen interview and waits for the drawer titled `title` with its type field. */
async function reschedule(page: Page, title: string): Promise<Locator> {
  await rescheduleButton(page).click();
  const d = drawerOf(page, title);
  await expect(d, `the drawer "${title}"`).toBeVisible();
  await expect(field(d, SW.type)).toBeVisible();
  await quiet(page);
  return d;
}
async function close(d: Locator): Promise<void> {
  await cancelButton(d).click();
  await expect(anyDrawer(d.page())).toHaveCount(0);
}
/** Everything the drawer shows or holds: its text, every input's value and every accessible name. */
const allOf = (d: Locator): Promise<string> => d.evaluate((root) => [
  (root as HTMLElement).innerText,
  ...[...root.querySelectorAll('input, textarea')].map((x) => (x as HTMLInputElement).value),
  ...[...root.querySelectorAll('[aria-label], [title], [placeholder]')].flatMap((x) => ['aria-label', 'title', 'placeholder'].map((a) => x.getAttribute(a) ?? '')),
].join(' | '));
const named = (id: string, at: string, type: string, label: string | null, extra: Partial<Iv> = {}) => bookedIv(id, at, { type, type_label: label, ...extra });

export function pageTests(): void {
  test.describe('NH-353 Reschedule drawer type field (page)', () => {
    test.beforeEach(noBackendOnly);

    // ---------------------------------------------------------------- AC-1
    test('AC-1 type_label "Screening call" (PHONE_SCREEN): the title is "Reschedule the Screening call interview", the read-only type field\'s value is "Screening call" and still readonly, and "Phone screen" shows nowhere in the drawer', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      await onTab(fx, [named('iv-n', sast(24, 10), 'PHONE_SCREEN', NAME)], '?tab=interviews&interview=iv-n');
      const d = await reschedule(page, `Reschedule the ${NAME} interview`);
      await expect(d.locator('.pp-drawer__title')).toHaveText(`Reschedule the ${NAME} interview`);
      await expect(field(d, SW.type), 'the company\'s own name in the field').toHaveValue(NAME);
      await expect(field(d, SW.type), 'still read only').toHaveAttribute('readonly', '');
      expect(await field(d, SW.type).evaluate((e) => getComputedStyle(e).textTransform), 'not re-cased on screen').toBe('none');
      expect(await allOf(d), 'no built-in words anywhere in the drawer').not.toMatch(/phone screen/i);
    });

    // ---------------------------------------------------------------- AC-2
    test('AC-2 A name with capitals inside ("Tech Deep Dive") shows in the field exactly so, and the title reads "Reschedule the Tech Deep Dive interview": the field and the title take the same value', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      await onTab(fx, [named('iv-c', sast(24, 10), 'TECHNICAL', CAPS)], '?tab=interviews&interview=iv-c');
      const d = await reschedule(page, `Reschedule the ${CAPS} interview`);
      await expect(field(d, SW.type), 'as saved, not re-cased').toHaveValue(CAPS);
      expect(await field(d, SW.type).evaluate((e) => getComputedStyle(e).textTransform), 'not re-cased on screen (no text-transform)').toBe('none');
      const title = (await d.locator('.pp-drawer__title').textContent() ?? '').trim();
      expect(/^Reschedule the (.+) interview$/.exec(title)?.[1], 'the title\'s name is the field\'s value').toBe(await field(d, SW.type).inputValue());
      expect(await allOf(d), 'no lower-cased copy and no built-in word').not.toMatch(/tech deep dive|\bTechnical\b/);
    });

    // ---------------------------------------------------------------- AC-3
    test('AC-3 No company name (type_label null, "" or "   "): the field shows today\'s words ("Phone screen", "Culture fit") and the title is today\'s ("Reschedule the phone screen interview"); never blank', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      const cases = [
        ['iv-0', 'PHONE_SCREEN', null], ['iv-1', 'PHONE_SCREEN', ''], ['iv-2', 'PHONE_SCREEN', '   '], ['iv-3', 'CULTURE_FIT', null], ['iv-4', 'CULTURE_FIT', '  '],
      ] as const;
      const list = cases.map(([id, type, label], i) => named(id, sast(24 + i, 10), type, label));
      await onTab(fx, list, `?tab=interviews&interview=${cases[0][0]}`);
      for (const [i, [id, type, label]] of cases.entries()) {
        if (i > 0) await choose(page, id, i);
        const words = type === 'PHONE_SCREEN' ? 'Phone screen' : 'Culture fit';
        const d = await reschedule(page, `Reschedule the ${words.toLowerCase()} interview`);
        await expect(field(d, SW.type), `${id} (${JSON.stringify(label)}): today's words`).toHaveValue(words);
        await expect(field(d, SW.type)).toHaveAttribute('readonly', '');
        await close(d);
      }
    });

    // ---------------------------------------------------------------- AC-4
    test('AC-4 One candidate, one named and one plain interview: each Reschedule shows its own value, and nothing of the last drawer stays in the field (named, plain, named again, all on one page load: rows chosen by clicking)', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      await onTab(fx, [named('iv-n', sast(24, 10), 'PHONE_SCREEN', NAME), named('iv-p', sast(25, 10), 'CULTURE_FIT', null)], '?tab=interviews&interview=iv-n');
      let d = await reschedule(page, `Reschedule the ${NAME} interview`);
      await expect(field(d, SW.type)).toHaveValue(NAME);
      await close(d);
      await clickRow(page, 1);
      d = await reschedule(page, 'Reschedule the culture fit interview');
      await expect(field(d, SW.type), 'the plain one: today\'s words').toHaveValue('Culture fit');
      expect(await allOf(d), 'nothing of the named one').not.toContain(NAME);
      await close(d);
      await clickRow(page, 0);
      d = await reschedule(page, `Reschedule the ${NAME} interview`);
      await expect(field(d, SW.type), 'the named one again').toHaveValue(NAME);
      expect(await allOf(d), 'nothing of the plain one').not.toMatch(/culture fit/i);
      await close(d);
    });

    // ---------------------------------------------------------------- AC-5
    test('AC-5 A\'s Recruiter has A\'s Reschedule drawer open with "Screening call" in the field and signs out; B\'s Recruiter signs in in the same tab and opens Reschedule on B\'s PHONE_SCREEN interview with no label: the field shows "Phone screen", and "Screening call" shows nowhere on the page at any moment', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      modules!.answers.B = ['onboarding', 'recruitment'];
      sched!.set(B_CAND, [named('iv-b', sast(24, 10), 'PHONE_SCREEN', null, { panel: [person(PEOPLE_B[0]!.name, 'WAITING', { person_id: PEOPLE_B[0]!.id })] })], { done: 0, total: 2 });
      await onTab(fx, [named('iv-n', sast(24, 10), 'PHONE_SCREEN', NAME)], '?tab=interviews&interview=iv-n');
      const d = await reschedule(page, `Reschedule the ${NAME} interview`);
      await expect(field(d, SW.type)).toHaveValue(NAME);
      await avatarButton(page).dispatchEvent('click');
      await page.getByRole('menuitem', { name: 'Sign out', exact: true }).dispatchEvent('click');
      await expect(page).toHaveURL(/\/sign-in/);
      await expect(anyDrawer(page), 'signing out closes the drawer').toHaveCount(0);
      await page.evaluate((words) => {
        const seen: string[] = [];
        (window as unknown as { __seenA: string[] }).__seenA = seen;
        const check = () => {
          const all = `${document.documentElement.outerHTML} ${[...document.querySelectorAll('input, textarea')].map((x) => (x as HTMLInputElement).value).join(' ')}`;
          for (const w of words) if (all.includes(w)) seen.push(`${w} at ${location.pathname}${location.search}`);
        };
        new MutationObserver(check).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
        document.addEventListener('input', check, true);
        check();
      }, [NAME]);
      const seenA = () => page.evaluate(() => (window as unknown as { __seenA?: string[] }).__seenA ?? ['the watcher is gone: the page was loaded again']);
      const who = WHO.recruiterB;
      if (cognito!.subOf(who.email) === undefined) cognito!.addAccount(who);
      modules!.assign(who.email, who.company);
      hire!.assign(who);
      await signIn.signInAs(who);
      await expect(page).toHaveURL(who.lands!);
      await inApp(page, `/hire/candidates/${B_CAND}?tab=interviews&interview=iv-b`);
      await interviewsDrawn(page);
      const b = await reschedule(page, 'Reschedule the phone screen interview');
      await expect(field(b, SW.type), 'B\'s interview: today\'s words').toHaveValue('Phone screen');
      expect(await allOf(b), 'nothing of A in B\'s drawer').not.toContain(NAME);
      expect(await seenA(), 'nothing of A at any moment').toEqual([]);
    });

    // ---------------------------------------------------------------- AC-6
    test('AC-6 A 40-character company name: the type field (whole name as its value) and the drawer\'s main button are visible and not under the top bar, and nothing scrolls sideways', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      expect(LONG.length).toBe(40);
      await onTab(fx, [named('iv-l', sast(24, 10), 'CULTURE_FIT', LONG)], '?tab=interviews&interview=iv-l');
      const d = await reschedule(page, `Reschedule the ${LONG} interview`);
      await page.waitForTimeout(600); // the drawer's slide-in
      await expect(field(d, SW.type), 'the whole name is the value').toHaveValue(LONG);
      const problems = await d.evaluate(async (drawer) => {
        const out: string[] = [];
        const width = document.documentElement.clientWidth;
        const typeInput = [...drawer.querySelectorAll<HTMLInputElement>('input[readonly]')].find((x) => x.value.length === 40);
        if (!typeInput) out.push('the type field was not found');
        const targets = [typeInput, ...drawer.querySelectorAll<HTMLElement>('.pp-drawer__footer button')].filter(Boolean) as HTMLElement[];
        for (const el of targets) {
          el.scrollIntoView({ block: 'center', inline: 'nearest' });
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const r = el.getBoundingClientRect();
          const name = `${el.tagName.toLowerCase()} "${((el as HTMLInputElement).value || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 30)}"`;
          if (r.width === 0 || r.height === 0) { out.push(`${name} has no size`); continue; }
          if (r.left < -1 || r.right > width + 1) out.push(`${name} is cut off sideways`);
          if (r.top < 0 || r.bottom > innerHeight + 1) out.push(`${name} is off screen`);
          const bar = document.querySelector('pp-top-navigation');
          const b = bar?.getBoundingClientRect();
          if (b && b.height && r.top < b.bottom && r.bottom > b.top) { const top = document.elementFromPoint(r.left + r.width / 2, Math.max(r.top + 2, b.top + 1)); if (top && bar!.contains(top)) out.push(`${name} is under the top bar`); }
        }
        if (document.documentElement.scrollWidth > width + 1) out.push(`the page scrolls sideways (${document.documentElement.scrollWidth})`);
        const body = drawer.querySelector('.pp-drawer__body');
        if (body && body.scrollWidth > body.clientWidth + 1) out.push('the drawer body scrolls sideways');
        return out;
      });
      expect(problems, 'the field and the main button fit').toEqual([]);
      await expect(mainButton(d, SW.reschedule)).toBeInViewport();
    });

    // ---------------------------------------------------------------- AC-7
    test('AC-7 Words: every visible string and accessible name in the Reschedule drawer is an approved word, the interview\'s own type_label, or today\'s type words (only where there is no label); no "null", "undefined" or "⟦"', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record, events, interviews, sched };
      await onTab(fx, [named('iv-n', sast(24, 10), 'PHONE_SCREEN', NAME), named('iv-c', sast(25, 10), 'TECHNICAL', CAPS), named('iv-p', sast(26, 10), 'CULTURE_FIT', null)], '?tab=interviews&interview=iv-n');
      const people = PEOPLE_A.map((x) => x.name);
      const check = async (d: Locator, state: string, typeLabels: string[], title: string) => {
        const ok = allowedWords({ typeLabels, people, first: 'Bongani', extra: [LINE, title] });
        const words = await wordsIn(d);
        expect(words.length, `${state}: words were read`).toBeGreaterThan(0);
        expect(words.filter((w) => !ok(w)), `${state}: only allowed words`).toEqual([]);
        expect(words.join(' | '), state).not.toMatch(BAD_WORDS);
        expect(await d.evaluate((el) => el.outerHTML), state).not.toContain('⟦');
      };
      const rows: Array<[string, number, string, string[]]> = [
        ['iv-n', 0, `Reschedule the ${NAME} interview`, [NAME]],
        ['iv-c', 1, `Reschedule the ${CAPS} interview`, [CAPS]],
        ['iv-p', 2, 'Reschedule the culture fit interview', TODAY_WORDS],
      ];
      for (const [id, index, title, labels] of rows) {
        if (index > 0) await choose(page, id, index);
        const d = await reschedule(page, title);
        await check(d, id, labels, title);
        await close(d);
      }
    });
  });
}
