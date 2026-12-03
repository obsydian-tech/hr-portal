import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { ON_DEV } from './support/fixtures';
import { forgetSignIn } from './support/sign-in-again';
import { closeNav, navHeadings, navItems, openNav as openNavOnce } from './support/mod-02/shell-snapshot';
import { COMPANY_ID, drawsIcon, expect, quiet, signInAs, test as base, watchErrors, type Who } from './support/rec-ui/harness';
import { KIT } from './support/rec-ui-06/kit';
import { SettingsFake, TYPES, realDefaults, type SettingsCall } from './support/rec-ui-06/settings-fake';
import { ADMINS_A, EDITABLE, KEPT_OUT, P, PAGES, UNKNOWN, clear, liveA, liveB, page as pageDef, seed, type PageDef } from './support/rec-ui-06/world';
import { LAMBDA } from './support/rec-12/lambda-harness';
import { A, B, TABLE, TENANTS, ask, bodyOf, calls, describe as describeRun, packTables, plain, rowsOf, statusOf } from './support/rec-12/world';
import { C as R12 } from './support/rec-12/callers';
import { devEnv } from './support/ten-02/dev';

/**
 * REC-UI-06 step A · Recruitment settings: seven Admin-only pages at /hire/settings (Jira NH-232, epic NH-223). Tier red.
 * One test (or a few) per acceptance criterion of step A, written from the card before any code.
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-232.md (final after two spec checks), with REC-UI-00.md.
 * Decisions D-232.1 to D-232.15: onboarding-cards/DECISIONS.md. The test writer's own choices (D-T-232.1 to .13): cards/rec-ui-06.md.
 *
 * The pages run against fakes in the browser: the Recruitment harness (support/rec-ui/harness.ts, read, never changed) for sign-in,
 * modules and the Hire routes, and support/rec-ui-06/settings-fake.ts for GET /v1/config and PUT /v1/config/{configType}, built from
 * the spec's API table. AC-10 runs the real lambda/manageTalentFlowConfig in a fresh Node process on REC-12's fake AWS (support/rec-12).
 * AC-14 runs on pepla-dev only. Nothing here calls AWS, Bedrock or any paid AI, and no step sends an email.
 *
 * Child locks of this card, in order on develop: acceptance-lock/rec-05.4 (NH-326, pushed), chat-03.1 (the admin frame may hold the new
 * group), rec-12.3 (company B's empty read may carry `defaults`), then this lock, acceptance-lock/rec-ui-06.
 */

// ---------------------------------------------------------------- fixtures

type Fx = { settings: SettingsFake | null };
const test = base.extend<Fx>({
  settings: [
    // After `hire`: a route added later answers first, so /v1/config is this card's fake, not the harness's.
    async ({ context, cognito, modules, hire: _hire }, use) => {
      if (ON_DEV) return use(null);
      modules!.answers.B = ['onboarding', 'recruitment']; // B has Recruitment on (spec AC-1); C has nothing.
      const fake = new SettingsFake((email) => cognito!.subOf(email));
      seed(fake);
      await fake.install(context);
      await use(fake);
    },
    { auto: true },
  ],
});

const phone = () => test.info().project.name === 'phone-390';
const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
const once = (name: string) => test.skip(name !== 'desktop-1280', 'Runs once: it has no screen width.');

// ---------------------------------------------------------------- the words (kit admin-settings.html at the synced ref, and CHAT-03's three lines)

const W = {
  group: 'Recruitment settings',
  loadFail: 'We could not load this setting. Try again.', // CHAT-03 W-A2 (D-232.4)
  saveFail: 'We could not save your change. Try again.', // CHAT-03 W-A3
  saved: 'Saved.', // CHAT-03 W-A4
  reset: 'Reset to defaults',
  live: 'Live',
  screening: 'Use the Screening stage',
  screeningOff: 'Off. Candidates skip this stage and go straight to the next one.',
  limitsCard: 'Time limits',
  limitsLine: 'The most time each stage may take. Change them under Time limits.',
  limitsCaption: 'Stages and their time limits',
  stepCard: 'The most time each step may take',
  firstContact: 'First contact',
  interview: 'Interview',
  hours: 'hours',
  people: 'people',
  interviews: 'interviews',
  scale: 'Scale',
  secondConfirmation: 'Second confirmation',
};
/** The eight reasons, in the kit's order and words (Not hired). */
const REASONS = ['Not the right skills', 'Not the right experience', 'Chose another candidate', 'Candidate withdrew', 'Salary did not match', 'Did not attend', 'Role closed', 'Other'];
const SCALE = ['1 out of 5, poor', '2 out of 5, fair', '3 out of 5, good', '4 out of 5, strong', '5 out of 5, excellent'];
/** AC-5: words that must never be on any of the seven pages. */
const NEVER = [
  'Offer created', 'Offer answer', 'IT setup review', 'Reminders', 'Due soon', 'Description', 'Experience guide', '{decider}', 'must confirm before this is final',
  'candidates are in Screening now', 'How long each step may take, and when people hear that time is running out.', 'From application to the first call or message',
  'From entering the stage to the interview feedback being done', 'SLA', 'Sentiment', 'Masked', 'Published by', 'Compare', 'Labels and experience guides used in scoring and offers.',
  'Scores are advice', 'Templates', 'Keeping data', 'Agent keys', 'Flags',
];

// ---------------------------------------------------------------- small helpers

const pathOf = (page: Page) => new URL(page.url()).pathname;
/** Opens the phone drawer unless it is already open (a link in it may leave it open); on a desktop the sidebar is always there. */
async function openNav(page: Page): Promise<void> {
  if ((await page.locator('pp-side-navigation').getAttribute('data-open')) === 'true') return;
  await openNavOnce(page);
}
const main = (page: Page) => page.locator('main');
const h1 = (page: Page) => main(page).locator('h1');
const badge = (page: Page) => main(page).locator('.pp-config-version');
const btn = (scope: Locator, name: string) => scope.getByRole('button', { name, exact: true });
const saveBtn = (page: Page, p: PageDef) => btn(main(page), p.save!);
const resetBtn = (page: Page) => btn(main(page), W.reset);
const card = (page: Page, title: string) => main(page).locator('.pp-card').filter({ has: page.locator('.pp-card__title', { hasText: new RegExp(`^\\s*${title}\\s*$`) }) });
const section = (page: Page, heading: string) => page.locator('pp-side-navigation ul.pp-side-navigation__section').filter({ has: page.locator('.pp-side-navigation__heading', { hasText: new RegExp(`^\\s*${heading}\\s*$`) }) });
const clone = <T>(v: T): T => structuredClone(v);
const levelLabels = (live: ReturnType<typeof liveA>) => [...live['SENIORITY_PROFILES']!.data.levels].sort((a: any, b: any) => a.order - b.order).map((l: any) => [l.key, l.label] as [string, string]);
/** Hours as the kit shows them: days when they divide by 24, else hours (rule 7, D-T-232.4). */
const asTime = (h: number) => (h % 24 === 0 ? `${h / 24} ${h === 24 ? 'day' : 'days'}` : `${h} ${h === 1 ? 'hour' : 'hours'}`);

/** The table row (Level column first) of a level, by its label. */
const levelRow = (page: Page, label: string) => main(page).locator('tbody tr').filter({ has: page.locator('td').first().filter({ hasText: new RegExp(`^\\s*${label}\\s*$`) }) });
/** The Panel size or Interviews field of a level on Interviews per level (column 3 or 2). */
const panelField = (page: Page, label: string) => levelRow(page, label).locator('td').nth(2).locator('input');
const interviewsField = (page: Page, label: string) => levelRow(page, label).locator('td').nth(1).locator('input');
const labelField = (page: Page, label: string) => main(page).getByRole('textbox', { name: `${label} label`, exact: true });
const moodField = (page: Page, n: number) => main(page).getByRole('textbox', { name: `Mood ${n}`, exact: true });
const limitField = (page: Page, name: string) => main(page).getByRole('textbox', { name, exact: true });
/** The numbered mood list (not the breadcrumb's list). */
const moodItems = (page: Page) => main(page).locator('.pp-card ol > li');
const confirmSwitch = (page: Page, label: string) => card(page, W.secondConfirmation).getByRole('switch', { name: label, exact: true });

type Ctx = { page: Page; signIn: any; cognito: any; modules: any; hire: any; settings: SettingsFake | null };

/** Signs a person in (fake Cognito, modules, the Hire fake and the settings fake know them) and waits for their first page. */
async function enter(fx: Ctx, who: Who): Promise<void> {
  fx.settings?.assign(who);
  await signInAs(fx.signIn, fx.cognito, fx.modules, fx.hire, who);
  await expect(fx.page).toHaveURL(who.lands!);
  await expect(fx.page.locator('main h1').first()).toBeVisible();
}

/** Opens a settings page by its address and waits until its reads are answered and the form (or the failure line) is drawn. */
async function open(fx: Ctx, p: PageDef, opts: { expectFailure?: boolean } = {}): Promise<void> {
  const before = fx.settings!.reads(p.type).length;
  await fx.page.goto(`/hire/settings/${p.path}`);
  await expect(h1(fx.page)).toHaveText(p.title);
  await expect.poll(() => fx.settings!.reads(p.type).length, { message: `${p.title} reads ${p.type}` }).toBeGreaterThan(before);
  if (opts.expectFailure) await expect(main(fx.page).getByText(W.loadFail, { exact: true })).toBeVisible();
  else await expect(main(fx.page).locator('input, [role="switch"], dd').first()).toBeVisible();
  await quiet(fx.page);
}

/** The settled read of `type` the page last got; `.answer` is what the fake answered. */
function lastRead(s: SettingsFake, type: string): SettingsCall { return [...s.reads(type)].reverse().find((c) => c.status === 200)!; }

/** Makes the one change a test uses on each editable page, and says what the sent `data` must then be (rule 4: only this field). */
async function change(page: Page, p: PageDef, read: any): Promise<any> {
  const want = clone(read);
  switch (p.path) {
    case 'stages':
      await main(page).getByRole('switch', { name: W.screening }).click();
      want.screening = !read.screening;
      break;
    case 'seniority-levels': {
      const mid = read.levels.find((l: any) => l.key === 'MID');
      await labelField(page, mid.label).fill('Specialist');
      want.levels = read.levels.map((l: any) => (l.key === 'MID' ? { ...l, label: 'Specialist' } : l));
      break;
    }
    case 'interviews-per-level': {
      const label = 'Associate';
      await panelField(page, label).fill('6');
      want.panelSize = { ...read.panelSize, MID: 6 };
      break;
    }
    case 'not-hired':
      await confirmSwitch(page, 'Associate').click();
      want.secondConfirmation = { ...read.secondConfirmation, MID: !read.secondConfirmation.MID };
      break;
    case 'time-limits':
      await limitField(page, W.interview).fill('100');
      want.INTERVIEW = 100;
      break;
    case 'mood-scale':
      await moodField(page, 2).fill('Curious');
      want.moods = read.moods.map((m: any, i: number) => (i === 1 ? { ...m, label: 'Curious' } : m));
      break;
    default: throw new Error(`no change for ${p.path}`);
  }
  return want;
}

/** What a PUT carried, checked as rule 4 says: the path, the type, the version, and nothing about the company. */
function expectPut(c: SettingsCall, p: PageDef, version: number, what: string): void {
  expect(c.path, `${what}: PUT /v1/config/${p.type}`).toMatch(new RegExp(`/v1/config/${p.type}$`));
  expect(c.method).toBe('PUT');
  expect(Object.keys(c.body ?? {}).sort(), `${what}: the body is { configType, data, expected_version }`).toEqual(['configType', 'data', 'expected_version']);
  expect(c.body.configType, `${what}: configType`).toBe(p.type);
  expect(c.body.expected_version, `${what}: expected_version is the version read`).toBe(version);
}

/** No company id, company key or company header anywhere in a request (rule 10, AC-11). */
function companyIn(c: SettingsCall): string[] {
  const found: string[] = [];
  const withoutToken = c.raw.replace(/"authorization":"[^"]*"/i, '"authorization":"<token>"');
  for (const id of Object.values(COMPANY_ID)) if (withoutToken.includes(id)) found.push(`the company id ${id}`);
  if (/"(company|company_id|companyId|tenant|tenant_id|tenantId|organisation|organization)"\s*:/i.test(c.rawBody ?? '')) found.push('a company key in the body');
  if (Object.keys(c.query).some((k) => /^(company|company_id|companyId|tenant|tenant_id|tenantId)$/i.test(k))) found.push('a company key in the query');
  if (/tenant|company/i.test(decodeURIComponent(c.path))) found.push('a company in the path');
  if (Object.keys(c.headers).some((h) => /^(x-)?(company|tenant)/i.test(h))) found.push('a company header');
  return found;
}

// ================================================================ AC-1 Who gets in

test.describe('AC-1 Who gets in', () => {
  test.beforeEach(noBackendOnly);

  for (const who of [...ADMINS_A, P.adminB]) {
    test(`AC-1 ${who.full} (${who.groups.join(', ')}, company ${who.company}) sees "Recruitment settings" right after Hire with the built pages in the kit's order (the seven, and Flags from step B), and each opens`, async ({ page, signIn, cognito, modules, hire, settings }) => {
      const fx = { page, signIn, cognito, modules, hire, settings };
      await enter(fx, who);
      await openNav(page);
      const headings = await navHeadings(page);
      expect(headings, 'one Recruitment settings group').toContain(W.group);
      expect(headings.filter((h) => h === W.group)).toHaveLength(1);
      // The kit's group order: right after Hire where Hire is there, and before every group that comes after Hire in the app's order.
      const ORDER = ['Records', 'Hire', W.group, 'Onboard', 'Leave', 'Comply', 'Help desk', 'Perform', 'Settings', 'Workspace'];
      const i = headings.indexOf(W.group);
      if (headings.includes('Hire')) expect(headings[i - 1], 'right after Hire').toBe('Hire');
      for (const h of headings.slice(i + 1)) expect(ORDER.indexOf(h) > ORDER.indexOf(W.group) || !ORDER.includes(h), `${h} comes after the group`).toBe(true);
      for (const h of headings.slice(0, i)) expect(['Records', 'Hire'], `${h} may come before the group`).toContain(h);
      // The built entries, in the kit's order, each with the kit's icon and its route. Child lock rec-ui-06.1 (NH-232 step B): Flags is
      // built too, in the kit's place between Time limits and Mood scale; rec-ui-06.1 B-1 checks it opens the Flags page.
      const items = section(page, W.group).locator('a.pp-side-navigation__item');
      const BUILT = [...PAGES.map((p) => ({ title: p.title, path: p.path })), { title: 'Flags', path: 'flags' }];
      const built = KIT.group.filter((g) => BUILT.some((p) => p.title === g.label));
      expect(built.map((g) => g.label), 'the kit names the built pages').toEqual(['Stages', 'Seniority levels', 'Interviews per level', 'What the panel scores', 'Not hired', 'Time limits', 'Flags', 'Mood scale']);
      await expect(items).toHaveCount(BUILT.length);
      for (const [n, g] of built.entries()) {
        const item = items.nth(n);
        await expect(item, `entry ${n + 1}`).toHaveText(g.label);
        await expect(item).toHaveAttribute('href', `/hire/settings/${BUILT.find((p) => p.title === g.label)!.path}`);
        expect(await drawsIcon(item, g.icon), `${g.label} draws the kit's icon ${g.icon}`).toBe(true);
      }
      expect(await page.locator('pp-side-navigation a[href^="/hire/settings"]').count(), 'no other link to the settings pages in the sidebar').toBe(BUILT.length);
      // Each entry opens its page (and /hire/settings itself opens Stages).
      for (const p of PAGES) {
        await openNav(page);
        await section(page, W.group).getByRole('link', { name: p.title, exact: true }).click();
        await expect.poll(() => pathOf(page)).toBe(`/hire/settings/${p.path}`);
        await expect(h1(page)).toHaveText(p.title);
      }
      await page.goto('/hire/settings');
      await expect.poll(() => pathOf(page)).toBe('/hire/settings/stages');
      await expect(h1(page)).toHaveText('Stages');
    });
  }

  test('AC-1 A Recruiter, HR, a hiring manager, an Employee and company C\'s Admin have no group and no link; each of the seven addresses sends them to their own first page and no /v1/config request is made', async ({ page, signIn, cognito, modules, hire, settings }) => {
    test.setTimeout(240_000);
    const fx = { page, signIn, cognito, modules, hire, settings };
    for (const who of KEPT_OUT) {
      await forgetSignIn(page);
      await enter(fx, who);
      await openNav(page);
      expect(await navHeadings(page), `${who.full}: no Recruitment settings group`).not.toContain(W.group);
      expect(await page.locator('a[href^="/hire/settings"]').count(), `${who.full}: no link to /hire/settings anywhere`).toBe(0);
      const before = settings!.real.length;
      for (const p of ['/hire/settings', ...PAGES.map((x) => `/hire/settings/${x.path}`)]) {
        await page.goto(p);
        await expect.poll(() => pathOf(page), { message: `${who.full} asks for ${p} and is sent to ${who.lands}` }).toBe(who.lands);
        await expect(page.locator('main h1').first()).toBeVisible();
        await expect(page.getByText(W.saveFail, { exact: true })).toHaveCount(0);
      }
      await quiet(page);
      expect(settings!.real.slice(before).map((c) => `${c.method} ${c.path}?${new URLSearchParams(c.query)}`), `${who.full}: no /v1/config request while asking for the settings pages`).toEqual([]);
    }
  });

  test('AC-1 A signed-out visitor asking for any of the seven addresses is sent to sign in, and no /v1/config request is made', async ({ page, settings }) => {
    for (const p of ['/hire/settings', ...PAGES.map((x) => `/hire/settings/${x.path}`)]) {
      await page.goto(p);
      await expect.poll(() => pathOf(page), { message: `${p} sends a visitor to sign in` }).toBe('/sign-in');
    }
    await quiet(page);
    expect(settings!.real, 'no /v1/config request').toEqual([]);
  });
});

// ================================================================ AC-2 Frame

test.describe('AC-2 Frame', () => {
  test.beforeEach(noBackendOnly);

  test('AC-2 Every page: breadcrumb, title, the kit\'s description line only where the spec keeps it, "Version n" and "Live" from the read; no "Published by", no "Compare"; Save disabled until a field changes', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    await enter(fx, P.adminA);
    for (const p of PAGES) {
      await open(fx, p);
      const crumbs = main(page).locator('.pp-breadcrumbs .pp-breadcrumbs__item');
      await expect(crumbs, `${p.title}: breadcrumb Recruitment settings > ${p.title}`).toHaveText([W.group, p.title]);
      await expect(h1(page)).toHaveText(p.title);
      const description = main(page).locator('.pp-page-header__description');
      if (p.description) await expect(description, `${p.title}: the kit's description line`).toHaveText(p.description);
      else await expect(description, `${p.title}: no description line (D-232.6, D-232.14; the kit has none on the others)`).toHaveCount(0);
      await expect(badge(page), `${p.title}: one version badge`).toHaveCount(1);
      await expect(badge(page)).toHaveClass(/pp-config-version--boxed/);
      await expect(badge(page).locator('.pp-config-version__version')).toHaveText(`Version ${liveA()[p.type]!.version}`);
      await expect(badge(page).locator('.pp-lozenge')).toHaveText(W.live);
      const text = await main(page).innerText();
      expect(text, `${p.title}: no "Published by" (G-20)`).not.toContain('Published by');
      expect(text, `${p.title}: no "Compare" (U-19)`).not.toContain('Compare');
      if (p.save) {
        await expect(saveBtn(page, p), `${p.title}: Save is drawn`).toBeVisible();
        await expect(saveBtn(page, p), `${p.title}: Save is disabled until a field changes`).toBeDisabled();
        await change(page, p, lastRead(settings!, p.type).answer.data);
        await expect(saveBtn(page, p), `${p.title}: a change enables Save`).toBeEnabled();
      }
      // Rule 1: the pages sit in the Admin frame, whose sidebar starts with "Back to Today" (lock check round 1, F-2).
      await openNav(page);
      await expect(page.locator('pp-side-navigation a.pp-side-navigation__item').filter({ hasText: /^\s*Back to Today\s*$/ }), `${p.title}: the Admin frame's "Back to Today" is in the sidebar`).toHaveCount(1);
      await closeNav(page);
    }
    expect(settings!.saves(), 'opening and changing saves nothing').toEqual([]);
  });

  test('AC-2 Nothing saved: no badge, the fields show the Standard pack from `defaults`, and Save sends expected_version 0 with the pack as the data', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    clear(settings!, 'A');
    const D = realDefaults();
    await enter(fx, P.adminA);
    for (const p of PAGES) {
      await open(fx, p);
      await expect(badge(page), `${p.title}: no badge when nothing is saved`).toHaveCount(0);
      expect(lastRead(settings!, p.type).answer.version, 'the fake answered "nothing saved"').toBeNull();
    }
    // The fields hold the pack's values.
    await open(fx, pageDef('seniority-levels'));
    for (const l of D['SENIORITY_PROFILES'].levels) await expect(labelField(page, l.label), `level ${l.key} shows the pack's label`).toHaveValue(l.label);
    await open(fx, pageDef('time-limits'));
    await expect(limitField(page, W.firstContact)).toHaveValue(String(D['SLA_THRESHOLDS'].APPLIED));
    await expect(limitField(page, W.interview)).toHaveValue(String(D['SLA_THRESHOLDS'].INTERVIEW));
    await open(fx, pageDef('mood-scale'));
    for (const [i, m] of D['SENTIMENT_SCALE'].moods.entries()) await expect(moodField(page, i + 1)).toHaveValue(m.label);
    await open(fx, pageDef('stages'));
    await expect(main(page).getByRole('switch', { name: W.screening })).toBeChecked({ checked: D['STAGE_CONFIG'].screening });
    // A save from the pack: expected_version 0 and the pack with only the changed field.
    const p = pageDef('time-limits');
    await open(fx, p);
    await limitField(page, W.interview).fill('100');
    await saveBtn(page, p).click();
    await expect(main(page).getByText(W.saved, { exact: true })).toBeVisible();
    const [put] = settings!.saves(p.type);
    expectPut(put!, p, 0, 'first save');
    expect(put!.body.data, 'the pack with only Interview changed').toEqual({ ...D['SLA_THRESHOLDS'], INTERVIEW: 100 });
    await expect(badge(page).locator('.pp-config-version__version'), 'the badge appears with the answer\'s version').toHaveText('Version 1');
  });

  test('AC-2 A failed read shows "We could not load this setting. Try again." and none of the page\'s fields, on every page and for each read it makes', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    await enter(fx, P.adminA);
    for (const p of PAGES) {
      for (const [n, type] of [p.type, ...p.alsoReads].entries()) {
        for (const how of n === 0 ? [{ status: 500 }, { abort: true }, { status: 403 }] : [{ status: 500 }]) {
          settings!.refuse({ method: 'GET', type, ...how, once: false });
          await open(fx, p, { expectFailure: true });
          await expect(main(page).locator('input, [role="switch"], textarea, table, dd'), `${p.title}, ${type} read failed (${JSON.stringify(how)}): no fields`).toHaveCount(0);
          await expect(badge(page), 'no badge').toHaveCount(0);
          if (p.save) await expect(saveBtn(page, p), 'no Save').toHaveCount(0);
          settings!.lift();
        }
      }
    }
    expect(settings!.saves(), 'nothing is saved').toEqual([]);
  });
});

// ================================================================ AC-3 Save

test.describe('AC-3 Save', () => {
  test.beforeEach(noBackendOnly);

  for (const p of EDITABLE) {
    test(`AC-3 ${p.title}: one press sends exactly one PUT with the version read; success shows the new version and "Saved."; the button is busy until the answer`, async ({ page, signIn, cognito, modules, hire, settings }) => {
      const fx = { page, signIn, cognito, modules, hire, settings };
      await enter(fx, P.adminA);
      await open(fx, p);
      const read = lastRead(settings!, p.type).answer;
      await change(page, p, read.data);
      settings!.refuse({ method: 'PUT', hold: true });
      await saveBtn(page, p).click();
      await expect.poll(() => settings!.saves().length).toBe(1);
      // While the answer is out: busy, and a second press sends nothing.
      await expect(saveBtn(page, p)).toHaveAttribute('aria-busy', 'true');
      await saveBtn(page, p).click({ force: true }).catch(() => undefined);
      await saveBtn(page, p).dispatchEvent('click').catch(() => undefined);
      await page.waitForTimeout(300);
      expect(settings!.saves(), 'one press, one request').toHaveLength(1);
      settings!.release();
      await expect(main(page).getByText(W.saved, { exact: true })).toBeVisible();
      await expect(badge(page).locator('.pp-config-version__version')).toHaveText(`Version ${read.version + 1}`);
      await quiet(page);
      const puts = settings!.saves();
      expect(puts, 'exactly one PUT').toHaveLength(1);
      expectPut(puts[0]!, p, read.version, p.title);
      expect(settings!.store.A[p.type]!.version, 'the fake moved one version').toBe(read.version + 1);
      expect(companyIn(puts[0]!), 'no company in the request').toEqual([]);
    });
  }

  const FAILS: Array<[string, { status?: number; body?: unknown; abort?: boolean }]> = [
    ['400 INVALID_SETTING', { status: 400, body: { error: 'Bad request', code: 'INVALID_SETTING' } }],
    ['403', { status: 403, body: { error: 'Forbidden' } }],
    ['409 STALE_VERSION', { status: 409, body: { error: 'Conflict', code: 'STALE_VERSION' } }],
    ['a network failure', { abort: true }],
  ];
  for (const p of EDITABLE) {
    test(`AC-3 ${p.title}: a 400, a 403, a 409 and a network failure each show "We could not save your change. Try again.", keep what was typed and keep the version`, async ({ page, signIn, cognito, modules, hire, settings }) => {
      const fx = { page, signIn, cognito, modules, hire, settings };
      await enter(fx, P.adminA);
      for (const [name, how] of FAILS) {
        await open(fx, p);
        const read = lastRead(settings!, p.type).answer;
        await change(page, p, read.data);
        const typed = await main(page).locator('input').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).type === 'checkbox' ? String((e as HTMLInputElement).checked) : (e as HTMLInputElement).value));
        const n = settings!.saves().length;
        settings!.refuse({ method: 'PUT', ...how });
        await saveBtn(page, p).click();
        await expect(main(page).getByText(W.saveFail, { exact: true }), `${name}: the failure line`).toBeVisible();
        await expect(main(page).getByText(W.saved, { exact: true }), `${name}: not "Saved."`).toHaveCount(0);
        expect(settings!.saves().length - n, `${name}: one request`).toBe(1);
        const after = await main(page).locator('input').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).type === 'checkbox' ? String((e as HTMLInputElement).checked) : (e as HTMLInputElement).value));
        expect(after, `${name}: the form keeps what the Admin typed`).toEqual(typed);
        await expect(badge(page).locator('.pp-config-version__version'), `${name}: the version does not move`).toHaveText(`Version ${read.version}`);
        await expect(saveBtn(page, p), `${name}: Save can be pressed again`).toBeEnabled();
        expect(settings!.store.A[p.type]!.version, `${name}: nothing was stored`).toBe(read.version);
      }
    });
  }
});

// ================================================================ AC-4 A save keeps everything else (safety line)

test.describe('AC-4 A save keeps everything else (safety line)', () => {
  test.beforeEach(noBackendOnly);

  for (const p of EDITABLE) {
    test(`AC-4 ${p.title}: the sent data deep-equals the read data with only the changed field changed (every rule 4 key and an unknown nested key kept)`, async ({ page, signIn, cognito, modules, hire, settings }) => {
      const fx = { page, signIn, cognito, modules, hire, settings };
      await enter(fx, P.adminA);
      await open(fx, p);
      const read = lastRead(settings!, p.type).answer.data;
      expect(read, 'the live data carries the unknown key').toMatchObject(UNKNOWN);
      const want = await change(page, p, read);
      await saveBtn(page, p).click();
      await expect(main(page).getByText(W.saved, { exact: true })).toBeVisible();
      const [put] = settings!.saves();
      expect(put!.body.data, `${p.title}: the read data with only the one field changed`).toEqual(want);
      expect(JSON.stringify(put!.body.data), 'key order and values as read apart from the change').toBe(JSON.stringify(want));
      expect(settings!.saves(), 'one save, of this page\'s own setting only').toHaveLength(1);
    });
  }

  test('AC-4 Interviews per level: interview_emails "ON" and candidate_interview_emails "OFF" come back exactly; with interview_emails absent it stays absent', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    const p = pageDef('interviews-per-level');
    await enter(fx, P.adminA);
    await open(fx, p);
    await panelField(page, 'Lead').fill('4');
    await saveBtn(page, p).click();
    await expect(main(page).getByText(W.saved, { exact: true })).toBeVisible();
    const sent = settings!.saves()[0]!.body.data;
    expect([sent.interview_emails, sent.candidate_interview_emails, sent.guestAllowed, sent.hrMayEnterForMember], 'the interview email switches and the other panel settings come back as read').toEqual(['ON', 'OFF', true, false]);
    // Without interview_emails.
    const { interview_emails: _gone, candidate_interview_emails: _also, ...noEmails } = liveA()['PANEL_CONFIG']!.data;
    settings!.put('A', 'PANEL_CONFIG', 9, noEmails);
    await open(fx, p);
    await panelField(page, 'Graduate').fill('3');
    await saveBtn(page, p).click();
    await expect(main(page).getByText(W.saved, { exact: true })).toBeVisible();
    const second = settings!.saves()[1]!.body;
    expect(second.expected_version).toBe(9);
    expect(Object.keys(second.data), 'absent stays absent: no interview_emails key, no candidate_interview_emails key').not.toContain('interview_emails');
    expect(Object.keys(second.data)).not.toContain('candidate_interview_emails');
    expect(second.data, 'and the rest as read').toEqual({ ...noEmails, panelSize: { ...noEmails.panelSize, JUNIOR: 3 } });
  });

  test('AC-4 Two changes and one save: both fields change, nothing else; a change typed back to the read value sends the read value', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    const p = pageDef('time-limits');
    await enter(fx, P.adminA);
    await open(fx, p);
    const read = lastRead(settings!, p.type).answer.data;
    await limitField(page, W.firstContact).fill('48');
    await limitField(page, W.interview).fill('99');
    await limitField(page, W.interview).fill(String(read.INTERVIEW));
    await saveBtn(page, p).click();
    await expect(main(page).getByText(W.saved, { exact: true })).toBeVisible();
    expect(settings!.saves()[0]!.body.data).toEqual({ ...read, APPLIED: 48 });
  });
});

// ================================================================ AC-5 Pages show only what rule 7 says

test.describe('AC-5 Pages show only what rule 7 says', () => {
  test.beforeEach(noBackendOnly);

  test('AC-5 Each page shows rule 7\'s labels, units and rows, and none of the words that must never show', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    const live = liveA();
    // Hired is drawn on Stages only when a value is stored.
    settings!.put('A', 'SLA_THRESHOLDS', 8, { ...live['SLA_THRESHOLDS']!.data, HIRED: 48 });
    await enter(fx, P.adminA);
    const levels = levelLabels(live);

    await open(fx, pageDef('stages'));
    await expect(main(page).getByRole('switch', { name: W.screening })).toBeVisible();
    await expect(card(page, W.limitsCard).locator('.pp-card__subtitle')).toHaveText(W.limitsLine);
    await expect(main(page).locator('table caption')).toHaveText(W.limitsCaption);
    await expect(main(page).locator('thead th')).toHaveText(['Stage', 'Time limit']);
    const sla = live['SLA_THRESHOLDS']!.data;
    await expect(main(page).locator('tbody tr'), 'Applied, Screening, Interview, Offer and the stored Hired').toHaveText([
      new RegExp(`Applied\\s*${asTime(sla.APPLIED)}`), new RegExp(`Screening\\s*${asTime(sla.SCREENING)}`), new RegExp(`Interview\\s*${asTime(sla.INTERVIEW)}`),
      new RegExp(`Offer\\s*${asTime(sla.OFFER)}`), new RegExp(`Hired\\s*${asTime(48)}`),
    ]);

    await open(fx, pageDef('seniority-levels'));
    await expect(main(page).locator('thead th'), 'Level and Label only (no Description, no Experience guide: C-6)').toHaveText(['Level', 'Label']);
    await expect(main(page).locator('tbody tr td:first-child'), 'one row per stored level, in `order`').toHaveText(levels.map(([, l]) => l));
    for (const [, l] of levels) await expect(labelField(page, l)).toHaveValue(l);
    await expect(btn(main(page), 'Save levels')).toBeVisible();
    await expect(btn(main(page), 'Save changes')).toHaveCount(0);

    await open(fx, pageDef('interviews-per-level'));
    await expect(main(page).locator('thead th')).toHaveText(['Level', 'Interviews', 'Panel size']);
    await expect(main(page).locator('tbody tr td:first-child')).toHaveText(levels.map(([, l]) => l));
    const req = live['INTERVIEW_TYPES']!.data.requiredByLevel;
    const panel = live['PANEL_CONFIG']!.data.panelSize;
    for (const [key, l] of levels) {
      await expect(interviewsField(page, l), `${l}: the count of requiredByLevel`).toHaveValue(String(req[key].length));
      await expect(panelField(page, l), `${l}: the panel size`).toHaveValue(String(panel[key]));
      await expect(levelRow(page, l).locator('td').nth(1).locator('.pp-text-field__suffix')).toHaveText(W.interviews);
      await expect(levelRow(page, l).locator('td').nth(2).locator('.pp-text-field__suffix')).toHaveText(W.people);
      for (const [f, col] of [[interviewsField(page, l), 'Interviews'], [panelField(page, l), 'Panel size']] as const) {
        const name = (await f.evaluate((el) => {
          const ids = el.getAttribute('aria-labelledby');
          if (ids) return ids.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
          return el.getAttribute('aria-label') ?? (el.id ? document.querySelector(`label[for="${el.id}"]`)?.textContent ?? '' : '');
        })).toLowerCase();
        expect(name, `${l} ${col}: the field has a name with the level and the column`).toContain(l.toLowerCase());
        expect(name).toContain(col.toLowerCase());
      }
    }

    await open(fx, pageDef('what-the-panel-scores'));
    const crit = live['SCORING_WEIGHTS']!.data.defaultCriteria.map((c: any) => c.label);
    for (const c of crit) await expect(main(page).getByRole('switch', { name: c, exact: true }), `${c}: drawn On`).toBeChecked();
    await expect(main(page).getByRole('switch')).toHaveCount(crit.length);
    await expect(card(page, W.scale).locator('dt')).toHaveText(['1', '2', '3', '4', '5']);
    await expect(card(page, W.scale).locator('dd')).toHaveText(SCALE);

    await open(fx, pageDef('not-hired'));
    for (const r of REASONS) await expect(main(page).getByRole('switch', { name: r, exact: true }), r).toBeVisible();
    const second = live['REJECTION_RULES']!.data.secondConfirmation;
    await expect(card(page, W.secondConfirmation).getByRole('switch')).toHaveCount(levels.length);
    for (const [key, l] of levels) await expect(confirmSwitch(page, l), `Second confirmation, ${l}`).toBeChecked({ checked: second[key] });

    await open(fx, pageDef('time-limits'));
    await expect(card(page, W.limitsCard).locator('.pp-card__subtitle')).toHaveText(W.stepCard);
    await expect(main(page).locator('.pp-field__label'), 'two rows: First contact and Interview').toHaveText([W.firstContact, W.interview]);
    await expect(limitField(page, W.firstContact)).toHaveValue(String(sla.APPLIED));
    await expect(limitField(page, W.interview), 'the stage-code key, not an old stage name').toHaveValue(String(sla.INTERVIEW));
    for (const f of [W.firstContact, W.interview]) {
      const row = main(page).locator('.pp-field--row').filter({ has: page.getByRole('textbox', { name: f, exact: true }) });
      await expect(row.locator('.pp-text-field__suffix')).toHaveText(W.hours);
      await expect(row.locator('.pp-field__help'), `${f}: the days hint`).toHaveText(asTime(f === W.firstContact ? sla.APPLIED : sla.INTERVIEW));
    }
    await limitField(page, W.interview).fill('30');
    await expect(main(page).locator('.pp-field--row').filter({ has: page.getByRole('textbox', { name: W.interview, exact: true }) }).locator('.pp-field__help'), 'the hint follows the typed hours').toHaveText(asTime(30));

    await open(fx, pageDef('mood-scale'));
    const moods = live['SENTIMENT_SCALE']!.data.moods;
    await expect(moodItems(page), 'a numbered list, one item per stored mood').toHaveCount(moods.length);
    for (const [i, m] of moods.entries()) {
      await expect(moodItems(page).nth(i).locator('.pp-badge')).toHaveText(String(i + 1));
      await expect(moodField(page, i + 1)).toHaveValue(m.label);
    }
    await expect(main(page).getByRole('switch'), 'no "Mood" switch (D-232.15)').toHaveCount(0);
    await expect(main(page).locator('table'), 'not a table').toHaveCount(0);

    for (const p of PAGES) {
      await open(fx, p);
      const text = await main(page).innerText();
      for (const w of NEVER) expect(text.includes(w), `${p.title}: "${w}" is never shown`).toBe(false);
    }
  });

  test('AC-5 Stages with Screening off and a Hired limit not stored: Screening reads "Off" and there is no Hired row', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    settings!.put('A', 'STAGE_CONFIG', 3, { screening: false });
    await enter(fx, P.adminA);
    await open(fx, pageDef('stages'));
    await expect(main(page).getByRole('switch', { name: W.screening })).not.toBeChecked();
    await expect(main(page).getByText(W.screeningOff, { exact: true })).toBeVisible();
    await expect(main(page).locator('tbody tr td:first-child')).toHaveText(['Applied', 'Screening', 'Interview', 'Offer']);
    await expect(main(page).locator('tbody tr').nth(1).locator('td').nth(1)).toHaveText('Off');
  });
});

// ================================================================ AC-6 Stages

test.describe('AC-6 Stages', () => {
  test.beforeEach(noBackendOnly);

  test('AC-6 The switch reflects `screening`; switching it off shows the off line and the Screening cell "Off"; Save sends screening false with all else kept', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    const p = pageDef('stages');
    await enter(fx, P.adminA);
    await open(fx, p);
    const sw = main(page).getByRole('switch', { name: W.screening });
    await expect(sw).toBeChecked();
    await expect(main(page).getByText(W.screeningOff, { exact: true }), 'no off line while it is on').toHaveCount(0);
    await expect(main(page).locator('tbody tr').nth(1).locator('td').nth(1)).toHaveText(asTime(liveA()['SLA_THRESHOLDS']!.data.SCREENING));
    await sw.click();
    await expect(sw).not.toBeChecked();
    await expect(main(page).getByText(W.screeningOff, { exact: true })).toBeVisible();
    await expect(main(page).locator('tbody tr').nth(1).locator('td').nth(1), 'the Screening cell reads Off').toHaveText('Off');
    await saveBtn(page, p).click();
    await expect(main(page).getByText(W.saved, { exact: true })).toBeVisible();
    expect(settings!.saves(), 'one save, of STAGE_CONFIG only (Time limits is read, never saved here)').toHaveLength(1);
    expect(settings!.saves()[0]!.body.data).toEqual({ ...liveA()['STAGE_CONFIG']!.data, screening: false });
  });

  test('AC-6 The table reads the four stage limits from SLA_THRESHOLDS by stage code, as days or hours', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    settings!.put('A', 'SLA_THRESHOLDS', 4, { APPLIED: 12, SCREENING: 168, INTERVIEW: 1, OFFER: 50, INTERVIEWING: 500, OFFER_APPROVAL: 999 });
    await enter(fx, P.adminA);
    await open(fx, pageDef('stages'));
    await expect(main(page).locator('tbody tr td:nth-child(2)')).toHaveText(['12 hours', '7 days', '1 hour', '50 hours']);
    expect(settings!.reads('SLA_THRESHOLDS').length, 'one more read: Time limits').toBeGreaterThan(0);
  });
});

// ================================================================ AC-7 Number and text fields

test.describe('AC-7 Number and text fields', () => {
  test.beforeEach(noBackendOnly);

  const CASES: Array<[string, (page: Page) => Locator, string[], string[]]> = [
    ['interviews-per-level', (pg) => panelField(pg, 'Associate'), ['0', '21', '2.5', '-3', 'abc', '', ' '], ['1', '20']],
    ['time-limits', (pg) => limitField(pg, W.interview), ['0', '721', '1.5', '-1', 'x', '', '7 2'], ['1', '720']],
    ['seniority-levels', (pg) => labelField(pg, 'Associate'), ['', '   ', 'x'.repeat(41), ` ${'y'.repeat(41)} `], ['A', 'z'.repeat(40), ` ${'w'.repeat(40)} `]],
    ['mood-scale', (pg) => moodField(pg, 3), ['', '    ', 'm'.repeat(41)], ['M', 'n'.repeat(40)]],
  ];
  for (const [path, field, bad, good] of CASES) {
    test(`AC-7 ${pageDef(path).title}: anything outside the rule shows the field's refusal and Save sends nothing; the edges are accepted`, async ({ page, signIn, cognito, modules, hire, settings }) => {
      const fx = { page, signIn, cognito, modules, hire, settings };
      const p = pageDef(path);
      await enter(fx, P.adminA);
      await open(fx, p);
      for (const v of bad) {
        await field(page).fill(v);
        await saveBtn(page, p).click({ force: true, timeout: 2_000 }).catch(() => undefined);
        await expect(field(page), `"${v}" is refused (the design system's invalid state)`).toHaveAttribute('aria-invalid', 'true');
        await page.waitForTimeout(150);
        expect(settings!.saves(), `"${v}": nothing is sent`).toEqual([]);
      }
      const words = await main(page).innerText();
      for (const w of ['must', 'between', 'Enter', 'invalid', 'Invalid', 'required', 'whole number']) expect(words, `no new words ("${w}")`).not.toContain(w);
      for (const v of good) {
        await field(page).fill(v);
        await expect(field(page), `"${v}" is accepted`).not.toHaveAttribute('aria-invalid', 'true');
      }
      // The last good value saves, trimmed (labels: 1 to 40 characters after trimming, D-T-232.6).
      await saveBtn(page, p).click();
      await expect(main(page).getByText(W.saved, { exact: true })).toBeVisible();
      const sent = JSON.stringify(settings!.saves()[0]!.body.data);
      expect(sent, 'the saved value is the trimmed text or the whole number').toContain(path === 'time-limits' ? ':720' : path === 'interviews-per-level' ? ':20' : JSON.stringify(good.at(-1)!.trim()));
    });
  }
});

// ================================================================ AC-8 Read-only parts

test.describe('AC-8 Read-only parts', () => {
  test.beforeEach(noBackendOnly);

  test('AC-8 What the panel scores has no enabled control, no Save and no Reset; Not hired\'s eight reasons are disabled and On; Interviews is not editable', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    await enter(fx, P.adminA);
    await open(fx, pageDef('what-the-panel-scores'));
    const controls = main(page).locator('input, textarea, select, [role="switch"]');
    expect(await controls.count(), 'the criteria switches are drawn').toBeGreaterThan(0);
    for (const c of await controls.all()) await expect(c, 'disabled').toBeDisabled();
    await expect(main(page).getByRole('button'), 'no button at all (no Save, no Reset)').toHaveCount(0);
    await open(fx, pageDef('not-hired'));
    for (const r of REASONS) {
      const sw = main(page).getByRole('switch', { name: r, exact: true });
      await expect(sw, `${r}: On`).toBeChecked();
      await expect(sw, `${r}: disabled`).toBeDisabled();
    }
    for (const [, l] of levelLabels(liveA())) await expect(confirmSwitch(page, l), `Second confirmation ${l} is editable`).toBeEnabled();
    await open(fx, pageDef('interviews-per-level'));
    for (const [, l] of levelLabels(liveA())) {
      await expect(interviewsField(page, l), `${l}: Interviews is disabled`).toBeDisabled();
      await expect(panelField(page, l), `${l}: Panel size is editable`).toBeEnabled();
    }
    expect(settings!.saves()).toEqual([]);
  });
});

// ================================================================ AC-9 Reset to defaults

test.describe('AC-9 Reset to defaults', () => {
  test.beforeEach(noBackendOnly);

  const RESETS: Array<[string, (page: Page, D: any) => Promise<void>, (read: any, D: any) => any]> = [
    ['stages', async (pg, D) => { await expect(main(pg).getByRole('switch', { name: W.screening })).toBeChecked({ checked: D.STAGE_CONFIG.screening }); },
      (read, D) => ({ ...read, screening: D.STAGE_CONFIG.screening })],
    ['not-hired', async (pg, D) => { for (const [k, l] of levelLabels(liveA())) await expect(confirmSwitch(pg, l)).toBeChecked({ checked: D.REJECTION_RULES.secondConfirmation[k] }); },
      (read, D) => ({ ...read, secondConfirmation: { ...read.secondConfirmation, ...D.REJECTION_RULES.secondConfirmation } })],
    ['time-limits', async (pg, D) => { await expect(limitField(pg, W.firstContact)).toHaveValue(String(D.SLA_THRESHOLDS.APPLIED)); await expect(limitField(pg, W.interview)).toHaveValue(String(D.SLA_THRESHOLDS.INTERVIEW)); },
      (read, D) => ({ ...read, APPLIED: D.SLA_THRESHOLDS.APPLIED, INTERVIEW: D.SLA_THRESHOLDS.INTERVIEW })],
    ['mood-scale', async (pg, D) => { for (const [i, m] of D.SENTIMENT_SCALE.moods.entries()) await expect(moodField(pg, i + 1)).toHaveValue(m.label); },
      (read, D) => ({ ...read, moods: read.moods.map((m: any) => ({ ...m, label: D.SENTIMENT_SCALE.moods.find((d: any) => d.key === m.key).label })) })],
  ];
  for (const [path, shows, sends] of RESETS) {
    test(`AC-9 ${pageDef(path).title}: Reset fills only this page's fields from \`defaults\`, sends nothing, enables Save; Save then keeps everything else`, async ({ page, signIn, cognito, modules, hire, settings }) => {
      const fx = { page, signIn, cognito, modules, hire, settings };
      const p = pageDef(path);
      const live = liveA();
      // Make the live values differ from the pack on every field the page shows.
      if (path === 'stages') live['STAGE_CONFIG']!.data.screening = false;
      if (path === 'not-hired') live['REJECTION_RULES']!.data.secondConfirmation = { JUNIOR: true, MID: true, SENIOR: true };
      if (path === 'time-limits') live['SLA_THRESHOLDS']!.data.APPLIED = 36;
      settings!.put('A', p.type, live[p.type]!.version, live[p.type]!.data);
      await enter(fx, P.adminA);
      await open(fx, p);
      const read = lastRead(settings!, p.type).answer;
      const D = read.defaults;
      expect(D, 'the read carries the Standard pack').toEqual(realDefaults()[p.type]);
      await expect(saveBtn(page, p)).toBeDisabled();
      const n = settings!.real.length;
      await resetBtn(page).click();
      await shows(page, realDefaults());
      await quiet(page);
      expect(settings!.real.slice(n), 'Reset sends no request').toEqual([]);
      await expect(saveBtn(page, p), 'Reset enables Save').toBeEnabled();
      await expect(badge(page).locator('.pp-config-version__version'), 'nothing saved yet').toHaveText(`Version ${read.version}`);
      await saveBtn(page, p).click();
      await expect(main(page).getByText(W.saved, { exact: true })).toBeVisible();
      expect(settings!.saves()[0]!.body.data, 'the read data with only this page\'s fields from the pack').toEqual(sends(read.data, realDefaults()));
    });
  }

  test('AC-9 Seniority levels, Interviews per level and What the panel scores have no Reset', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    await enter(fx, P.adminA);
    for (const path of ['seniority-levels', 'interviews-per-level', 'what-the-panel-scores']) {
      await open(fx, pageDef(path));
      await expect(resetBtn(page), `${path}: no Reset`).toHaveCount(0);
    }
  });
});

// ================================================================ AC-10 Standard pack in the read (the Lambda)

test.describe('AC-10 Standard pack in the read (the real manageTalentFlowConfig on REC-12\'s fake AWS)', () => {
  test.skip(ON_DEV, 'No-backend run only: it runs the Lambda on a fake AWS.');

  const read = (caller: any, type: string, t: any) => ask('manageTalentFlowConfig', caller, { method: 'GET', query: { configType: type, active: 'true' } }, { tables: t });
  const put = (caller: any, type: string, data: unknown, t: any, expected?: number) =>
    ask('manageTalentFlowConfig', caller, { method: 'PUT', body: { configType: type, data, ...(expected === undefined ? {} : { expected_version: expected }) } }, { tables: t });
  const lines = (r: any) => calls(r).map((c: any) => `${c.service} ${c.op}${c.table ? ' ' + c.table : ''}`);
  const A_ONLY = 'A-only mood 7Q';
  /** Company A with the Standard pack and a saved SENTIMENT_SCALE whose moods are not the pack's. */
  function worldWithAMood() {
    const base = packTables();
    const live = bodyOf(read(R12.adminOnly, 'SENTIMENT_SCALE', base));
    const moods = [{ key: 'A_ONLY_7Q', label: A_ONLY, atRisk: false }, { key: 'A_ONLY_8Q', label: 'A-only second mood 8Q', atRisk: true }];
    const r = put(R12.adminOnly, 'SENTIMENT_SCALE', { moods }, base, live.version);
    expect(statusOf(r), `A's Admin saves a mood scale of A's own (${describeRun(r)})`).toBe(200);
    return r.tables;
  }

  test('AC-10 Every one of the twelve types answers `defaults` deep-equal to DEFAULTS[type], saved (company A) and nothing saved (company B); the rest of the answer is as before; no new AWS call', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(6 * 60_000);
    const D = realDefaults();
    const t = packTables();
    for (const type of TYPES) {
      const a = read(R12.recruiter, type, t);
      expect.soft(statusOf(a), `${type}: A's Recruiter still reads (${describeRun(a)})`).toBe(200);
      const { defaults: aDefaults, ...aRest } = bodyOf(a) ?? {};
      expect.soft(aDefaults, `${type}: A's saved read carries defaults = DEFAULTS.${type}`).toEqual(D[type]);
      const row = rowsOf(t, TABLE.config).find((r) => r['PK'] === `TENANT#${A}` && r['GSI1PK'] === `TENANT#${A}#ACTIVE` && r['GSI1SK'] === `CONFIG#${type}`);
      expect.soft(aRest, `${type}: the rest of A's answer is the stored row, as before`).toEqual(row);
      expect.soft(lines(a), `${type}: the same AWS calls as before (the company's modules, then the active version)`).toEqual([`dynamodb GetItem ${TENANTS}`, `dynamodb Query ${TABLE.config}`]);
      const b = read(R12.adminB, type, t);
      expect.soft(statusOf(b), `${type}: B's Admin reads`).toBe(200);
      const { defaults: bDefaults, ...bRest } = bodyOf(b) ?? {};
      expect.soft(bDefaults, `${type}: B's empty read carries defaults = DEFAULTS.${type}`).toEqual(D[type]);
      expect.soft(bRest, `${type}: the rest of B's answer is the empty answer, as before`).toEqual({ configType: type, version: null, isActive: false, data: {}, createdAt: null, updatedAt: null });
      expect.soft(lines(b)).toEqual([`dynamodb GetItem ${TENANTS}`, `dynamodb Query ${TABLE.config}`]);
    }
    // A type outside the twelve has no `defaults`.
    const other = bodyOf(read(R12.adminOnly, 'IT_QUEUES', t));
    expect.soft(other && 'defaults' in other, 'a type outside the twelve carries no defaults').toBe(false);
    // The history read (no active=true) is as before: no defaults.
    const history = bodyOf(ask('manageTalentFlowConfig', R12.recruiter, { method: 'GET', query: { configType: 'RETENTION' } }, { tables: t }));
    expect.soft(Object.keys(history ?? {}).sort(), 'the history read answers { items, count } only').toEqual(['count', 'items']);
  });

  test('AC-10 Who may read is unchanged: an Employee, a manager and HR without the tick are 403, company D (Recruitment off) gets the module refusal before any settings read; a save still answers as before', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const t = packTables();
    for (const c of [R12.employee, R12.hmC1, R12.hrNoTick, R12.guest]) {
      const r = read(c, 'STAGE_CONFIG', t);
      expect.soft(statusOf(r), `${c.name}: 403 (${describeRun(r)})`).toBe(403);
      expect.soft(JSON.stringify(bodyOf(r)), `${c.name}: no defaults in a refusal`).not.toContain('screening');
      expect.soft(lines(r).filter((l) => l.includes(TABLE.config)), `${c.name}: no settings read`).toEqual([]);
    }
    const d = read(R12.recruiterD, 'STAGE_CONFIG', t);
    expect.soft(statusOf(d), `D's Recruiter: refused (${describeRun(d)})`).toBe(403);
    expect.soft(JSON.stringify(bodyOf(d)), 'no defaults in the module refusal').not.toContain('screening');
    expect.soft(lines(d).filter((l) => l.includes(TABLE.config)), 'the module refusal comes before any settings read').toEqual([]);
    const s = put(R12.adminOnly, 'STAGE_CONFIG', { screening: false }, t, bodyOf(read(R12.adminOnly, 'STAGE_CONFIG', t)).version);
    expect.soft(Object.keys(bodyOf(s) ?? {}).sort(), 'a save answers { configType, version, previousVersion }, no defaults').toEqual(['configType', 'previousVersion', 'version']);
  });

  test('AC-10 Company walk: A holds a mood label not in the pack; B\'s whole answer, `defaults` included, holds none of it, saved or not', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const t = worldWithAMood();
    const aMood = bodyOf(read(R12.adminOnly, 'SENTIMENT_SCALE', t));
    expect(JSON.stringify(aMood.data), 'A\'s own read holds A\'s mood').toContain(A_ONLY);
    expect(aMood.defaults, 'A\'s defaults are the pack, not A\'s live data').toEqual(realDefaults()['SENTIMENT_SCALE']);
    expect(JSON.stringify(aMood.defaults)).not.toContain('A-only');
    // B with nothing saved.
    const b1 = bodyOf(read(R12.adminB, 'SENTIMENT_SCALE', t));
    expect(JSON.stringify(b1), 'B\'s empty answer, defaults included, holds nothing of A\'s mood').not.toContain('A-only');
    expect(JSON.stringify(b1)).not.toContain('A_ONLY');
    expect([b1.version, b1.data], 'no A version, no A data').toEqual([null, {}]);
    expect(b1.defaults).toEqual(realDefaults()['SENTIMENT_SCALE']);
    expect(JSON.stringify(b1), 'and no company id of A').not.toContain(A);
    // B with a saved row of its own.
    const saved = put(R12.adminB, 'SENTIMENT_SCALE', { moods: [{ key: 'B1', label: 'B mood one', atRisk: false }, { key: 'B2', label: 'B mood two', atRisk: true }] }, t, 0);
    expect(statusOf(saved), `B saves its own (${describeRun(saved)})`).toBe(200);
    const b2 = bodyOf(read(R12.recruiterB, 'SENTIMENT_SCALE', saved.tables));
    expect(b2.version, 'B\'s own version').toBe(1);
    expect(b2.data.moods.map((m: any) => m.label), 'B\'s own row').toEqual(['B mood one', 'B mood two']);
    expect(b2.defaults).toEqual(realDefaults()['SENTIMENT_SCALE']);
    expect(JSON.stringify(b2), 'B\'s saved answer holds nothing of A\'s').not.toContain('A-only');
    expect(JSON.stringify(b2)).not.toContain(A);
    // A body or query naming A changes nothing for B.
    const forged = ask('manageTalentFlowConfig', R12.adminB, { method: 'GET', query: { configType: 'SENTIMENT_SCALE', active: 'true', tenantId: A, tenant_id: A } }, { tables: t });
    expect(JSON.stringify(bodyOf(forged)), 'a query naming A still reads B').not.toContain('A-only');
  });

  test('AC-10 The Lambda change is inside handleGet only: the rest of manageTalentFlowConfig/index.js is as on develop', async ({}, testInfo) => {
    once(testInfo.project.name);
    const src = readFileSync(join(LAMBDA, 'manageTalentFlowConfig', 'index.js'), 'utf8');
    const start = src.indexOf('async function handleGet(event) {');
    expect(start, 'handleGet is still there, with the same signature').toBeGreaterThan(0);
    let i = src.indexOf('{', start);
    for (let depth = 0; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) break; }
    const outside = (src.slice(0, start) + '/*handleGet*/' + src.slice(i + 1)).replace(/\s+/g, ' ');
    // Child lock rec-ui-06.2 (REC-03.3, NH-257): a saved SLA_THRESHOLDS is folded into the six stage codes after the check and before the
    // write, on PUT and POST (one helper, folded()). The pin is that change exactly, as in the REC-03.3 throwaway patch; nothing else moved.
    // Lock nh-249 (NH-249 rule 2): PUT and POST write the version, the old version's switch-off and the audit row in one transaction, and PUT
    // needs expected_version. The pin is that change exactly, as in the NH-249 throwaway patch (the builder copies its index.js hunk).
    // Lock nh-250 (NH-250 rule 7): the unused TTL_365_DAYS_S is deleted and the two header comments say a switched-off version is kept for
    // good with no expiry. The pin is that change exactly, as in the NH-250 throwaway patch (the builder copies its index.js hunk).
    // Lock nh-253 (NH-253 rules 7 to 9): invalidSetting refuses a save over 100 000 bytes before any read, re-checks the four per-level
    // settings on a levels change, and writes one CONFIG_INVALID line per refusal. The pin is that change exactly, as in the NH-253 throwaway
    // patch (the builder copies its index.js hunk).
    // Lock nh-254 (NH-254 rules 1 to 5): PUT and POST refuse a save whose address id names another setting than the body, after the
    // required-fields check and before invalidSetting (one helper, wrongAddress()). The pin is that change exactly, as in the NH-254 throwaway
    // patch (the builder copies its index.js hunk).
    expect(createHash('sha256').update(outside).digest('hex'), 'no line outside handleGet changed (spaces aside) but the REC-03.3 save fold, the NH-249 one write, the NH-250 comments, the NH-253 checks in invalidSetting and the NH-254 address check: same guards, same order').toBe('c25f5bf105541725ed4c715d6c55a1ed1e4e66a65f01f5e34185d0d69f1dfdd8');
  });
});

// ================================================================ AC-11 Company B

test.describe('AC-11 Company B', () => {
  test.beforeEach(noBackendOnly);

  test('AC-11 B\'s Admin sees B\'s values and versions only, and B\'s save changes B\'s row, never A\'s; no request carries a company', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    const b = liveB();
    await enter(fx, P.adminB);
    for (const p of PAGES) {
      await open(fx, p);
      await expect(badge(page).locator('.pp-config-version__version'), `${p.title}: B's version`).toHaveText(`Version ${b[p.type]!.version}`);
      const text = await main(page).innerText();
      const values = await main(page).locator('input').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
      for (const w of ['Graduate', 'Associate', 'Lead', 'Keen', 'Gone quiet', 'Technical skills', 'Safety on site']) {
        expect(text.includes(w) || values.includes(w), `${p.title}: nothing of A's ("${w}")`).toBe(false);
      }
    }
    await open(fx, pageDef('seniority-levels'));
    for (const l of ['Trainee', 'Specialist', 'Principal']) await expect(labelField(page, l)).toHaveValue(l);
    await open(fx, pageDef('interviews-per-level'));
    await expect(panelField(page, 'Principal')).toHaveValue('9');
    await expect(interviewsField(page, 'Trainee')).toHaveValue('0');
    await open(fx, pageDef('mood-scale'));
    await expect(moodItems(page)).toHaveCount(2);
    await moodField(page, 1).fill('Very keen');
    await saveBtn(page, pageDef('mood-scale')).click();
    await expect(main(page).getByText(W.saved, { exact: true })).toBeVisible();
    expect(settings!.store.B['SENTIMENT_SCALE']!.version, 'B\'s row moved').toBe(19);
    expect(settings!.store.A['SENTIMENT_SCALE'], 'A\'s row is as it was').toEqual(expect.objectContaining({ version: liveA()['SENTIMENT_SCALE']!.version, data: liveA()['SENTIMENT_SCALE']!.data }));
    for (const c of settings!.real) {
      expect(companyIn(c), `${c.method} ${c.path}: no company in path, query, body or header`).toEqual([]);
      expect(c.company, 'every call was B\'s Admin\'s').toBe('B');
    }
  });

  test('AC-11 A\'s Admin signs out and B\'s Admin signs in on the same tab with no reload: on a settings page B never sees A\'s values, while B\'s read is held or after it', async ({ page, signIn, cognito, modules, hire, settings }) => {
    test.setTimeout(180_000);
    const fx = { page, signIn, cognito, modules, hire, settings };
    // A's words that B must never see, and B's own word that must show (lock check round 1, F-1).
    const CASES: [string, string[], string][] = [
      ['mood-scale', ['Keen', 'Warm', 'Gone quiet', 'Version 3'], 'Eager'],
      ['seniority-levels', ['Graduate', 'Associate', 'Lead', 'Version 4'], 'Specialist'],
      ['time-limits', ['Version 8'], 'Version 17'],
    ];
    const signOut = async () => {
      await page.getByRole('button', { name: /^Your account/ }).click();
      await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
      await expect.poll(() => pathOf(page)).toBe('/sign-in');
    };
    const shown = async () => `${await main(page).innerText()}\n${(await main(page).locator('input').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))).join('|')}`;
    for (const [path, aWords, bWord] of CASES) {
      const p = pageDef(path);
      seed(settings!);
      await forgetSignIn(page);
      await enter(fx, P.adminA);
      await open(fx, p);
      for (const w of aWords) expect(await shown(), `${p.title}: A sees their own ${w}`).toContain(w);
      await signOut();
      // B signs in on the same tab: no goto, no reload.
      settings!.assign(P.adminB);
      if (cognito!.subOf(P.adminB.email) === undefined) cognito!.addAccount(P.adminB);
      modules!.assign(P.adminB.email, P.adminB.company);
      hire!.assign(P.adminB);
      await signIn.signInAs(P.adminB);
      await expect(page).toHaveURL(P.adminB.lands!);
      settings!.refuse({ method: 'GET', type: p.type, hold: true });
      await openNav(page);
      await section(page, W.group).getByRole('link', { name: p.title, exact: true }).click();
      await expect.poll(() => pathOf(page)).toBe(`/hire/settings/${p.path}`);
      await expect(h1(page)).toHaveText(p.title);
      await page.waitForTimeout(600);
      let t = await shown();
      for (const w of aWords) expect(t, `${p.title}: while B's read is held, nothing of A's (${w})`).not.toContain(w);
      settings!.release();
      await expect.poll(shown, { message: `${p.title}: B's own value shows` }).toContain(bWord);
      await quiet(page);
      t = await shown();
      for (const w of aWords) expect(t, `${p.title}: after B's read, nothing of A's (${w})`).not.toContain(w);
      await closeNav(page);
      await signOut();
    }
  });

  test('AC-11 No request from A\'s Admin, on any page, read or save, carries tenant_id, tenantId, company or a company id', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    await enter(fx, P.adminA);
    for (const p of EDITABLE) {
      seed(settings!); // each page from A's live settings (an earlier save here renamed a level)
      await open(fx, p);
      await change(page, p, lastRead(settings!, p.type).answer.data);
      await saveBtn(page, p).click();
      await expect(main(page).getByText(W.saved, { exact: true })).toBeVisible();
    }
    expect(settings!.saves()).toHaveLength(EDITABLE.length);
    for (const c of settings!.real) {
      expect(companyIn(c), `${c.method} ${c.path}`).toEqual([]);
      expect(c.raw.replace(/"authorization":"[^"]*"/i, ''), 'no tenant word anywhere').not.toMatch(/tenant/i);
    }
  });
});

// ================================================================ AC-12 Phone

test.describe('AC-12 Phone', () => {
  test.beforeEach(noBackendOnly);
  test.beforeEach(() => test.skip(!phone(), 'Phone width only.'));

  test('AC-12 At 390 wide every page, its title, badge, table (stacked), fields and buttons are visible and not under the top bar, with no sideways scroll', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    await enter(fx, P.adminA);
    const errors = watchErrors(page);
    for (const p of PAGES) {
      await open(fx, p);
      const top = (await page.locator('pp-top-navigation').boundingBox())!;
      const parts = [h1(page), badge(page), ...(p.save ? [saveBtn(page, p)] : []), ...(p.reset ? [resetBtn(page)] : []), main(page).locator('input:visible, [role="switch"]:visible, td:visible').last()];
      for (const part of parts) {
        await part.scrollIntoViewIfNeeded();
        await expect(part).toBeVisible();
        const box = (await part.boundingBox())!;
        expect(box.y, `${p.title}: not under the top bar`).toBeGreaterThanOrEqual(top.y + top.height - 1);
        expect(box.x + box.width, `${p.title}: inside the screen`).toBeLessThanOrEqual(391);
      }
      for (const t of await main(page).locator('table').all()) await expect(t, `${p.title}: tables stack on phones`).toHaveClass(/pp-table--stack/);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(wide, `${p.title}: no sideways scroll`).toBeLessThanOrEqual(0);
    }
    expect(errors).toEqual([]);
  });

  test('AC-12 The phone drawer reaches every entry of the new group', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    await enter(fx, P.adminA);
    for (const p of PAGES) {
      await openNav(page);
      const link = section(page, W.group).getByRole('link', { name: p.title, exact: true });
      await link.scrollIntoViewIfNeeded();
      await expect(link, `${p.title} can be reached in the drawer`).toBeVisible();
      await link.click();
      await expect.poll(() => pathOf(page)).toBe(`/hire/settings/${p.path}`);
      await expect(h1(page)).toHaveText(p.title);
    }
  });
});

// ================================================================ AC-13 Kit match and words

test.describe('AC-13 Kit match and words', () => {
  test.beforeEach(noBackendOnly);

  const DS = join(__dirname, '..', '..', 'src', 'styles', 'design-system');
  const known = (): Set<string> => new Set(['components.css', 'tokens/base.css'].flatMap((f) => readFileSync(join(DS, f), 'utf8').match(/\.pp-[a-z0-9_-]+/g) ?? []).map((c: string) => c.slice(1)));
  // Layout helpers and the kit's inline-frame classes; text styles (help lines that are not drawn use them).
  const SKIP = [/^pp-gap-/, /^pp-inline/, /^pp-stack/, /--inline$/, /^pp-text(--|$)/, /^pp-grow/, /^pp-shrink$/];
  /** What rule 3 and rule 7 leave out of each screen: the Compare button, the in-Screening message, the decider line, Description and the Mood switch, and so on. */
  // A switch row: the kit draws a field label beside a switch whose own name is hidden and whose visible words are "On"/"Off"; the app's
  // pp-toggle draws its name as its label (no new design system part in step A, spec "Design system"), so the row's pp-field classes and
  // the hidden name may be missing (D-T-232.13). The switch itself (pp-toggle, pp-toggle__input, pp-toggle__label) is still required.
  const SWITCH_ROW = [/^pp-field$/, /^pp-field--row$/, /^pp-field__label$/, /^pp-visually-hidden$/];
  const LEFT_OUT: Record<string, RegExp[]> = {
    // The off line (pp-toggle__description) is drawn only while Screening is off: AC-5 and AC-6 check it; company A has it on.
    'Stage setup': [/^pp-config-version__actions$/, /^pp-button--small$/, /^pp-section-message/, /^pp-toggle__description$/],
    // No description line on Seniority levels (D-232.6) and Time limits (D-232.14).
    'Seniority levels': [/^pp-textarea$/, /^pp-page-header__description$/],
    'Interviews per level': [],
    'Scoring weights': [/^pp-config-version__actions$/, /^pp-button--small$/, /^pp-form__footer$/, /^pp-button(--primary|--subtle)?$/, /^pp-icon-tile$/, ...SWITCH_ROW],
    'Not hired': [/^pp-field__help$/, ...SWITCH_ROW],
    'SLA thresholds': [/^pp-config-version__actions$/, /^pp-button--small$/, /^pp-page-header__description$/],
    'Mood scale': [/^pp-toggle/],
  };
  const classesOf = async (scope: Locator) => new Set(await scope.evaluate((root) => [...new Set([root, ...root.querySelectorAll('*')].flatMap((el) => [...el.classList]).filter((c) => c.startsWith('pp-')))]));

  test('AC-13 The app stays synced at the design system ref the kit was captured at', async () => {
    const sync = JSON.parse(readFileSync(join(DS, 'sync.json'), 'utf8')) as { ref: string };
    expect(sync.ref, 'a design system change needs these structures captured again (a child lock)').toBe(KIT.ref);
  });

  for (const p of PAGES) {
    test(`AC-13 ${p.title} matches the kit screen "${p.kit}" (less what the spec leaves out), uses only design system parts, and shows only kit words, the three CHAT-03 lines and the company's own values`, async ({ page, signIn, cognito, modules, hire, settings }) => {
      const fx = { page, signIn, cognito, modules, hire, settings };
      await enter(fx, P.adminA);
      await open(fx, p);
      const screen = (KIT.screens as Record<string, { main: readonly string[]; words: readonly string[] }>)[phone() ? `${p.kit} (phone)` : p.kit]!;
      const have = await classesOf(main(page));
      const missing = screen.main.filter((c) => !have.has(c) && ![...SKIP, ...LEFT_OUT[p.kit]!].some((re) => re.test(c)));
      expect(missing, 'classes the kit screen has and the page lacks').toEqual([]);
      const all = known();
      const found = await main(page).evaluate((el) => ({
        classes: [...new Set([el, ...el.querySelectorAll('*')].flatMap((e) => [...e.classList]).filter((c) => c.startsWith('pp-')))],
        other: [...new Set([...el.querySelectorAll('*')].flatMap((e) => [...e.classList]).filter((c) => !/^(pp-|ng-|lucide)/.test(c)))],
        styled: [...el.querySelectorAll('[style]')].filter((e) => !/^(--[\w-]+:[^;]*;?\s*)+$/.test(e.getAttribute('style') ?? '')).map((e) => e.tagName.toLowerCase()),
        styles: el.querySelectorAll('style').length,
        texts: (() => { const out: string[] = []; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); while (w.nextNode()) { const t = (w.currentNode.textContent ?? '').replace(/\s+/g, ' ').trim(); if (t) out.push(t); } return out; })(),
        values: [...el.querySelectorAll('input')].map((i) => (i as HTMLInputElement).value),
      }));
      expect(found.classes.filter((c) => !all.has(c)), 'every pp-* class exists in the design system').toEqual([]);
      expect(found.other, 'no class outside the design system').toEqual([]);
      expect(found.styled, 'no style attribute that sets a look').toEqual([]);
      expect(found.styles, 'no style element').toBe(0);
      expect(found.classes, 'Interviews per level and Time limits use the kit\'s fit field (F-4)').toEqual(expect.arrayContaining(['interviews-per-level', 'time-limits'].includes(p.path) ? ['pp-text-field--fit', 'pp-text-field--numeric', 'pp-text-field__suffix'] : []));
      // Words: kit words of the seven screens, the three CHAT-03 lines, numbers, versions, times, and the company's own stored labels.
      const kitWords = new Set(Object.values(KIT.screens).flatMap((s) => s.words as readonly string[]));
      const data = JSON.stringify(liveA());
      const labels = new Set([...data.matchAll(/"label":"([^"]+)"/g)].map((m) => m[1]!));
      const ok = (t: string) => kitWords.has(t) || [W.loadFail, W.saveFail, W.saved].includes(t) || labels.has(t)
        || [...labels].some((l) => [`${l} label`, `${l} Interviews`, `${l} interviews`, `${l} Panel size`, `${l} panel size`].includes(t))
        || /^(Version \d+|\d+|\d+ (day|days|hour|hours)|Mood \d+)$/.test(t) || REASONS.includes(t) || SCALE.includes(t);
      expect(found.texts.filter((t) => !ok(t)), 'every piece of text is a kit string, a CHAT-03 line or the company\'s own value').toEqual([]);
    });
  }

  test('AC-13 The words on every page and in every state: never "Masked", "SLA", "Sentiment" or any of AC-5\'s words, including after a failed read and a failed save', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    await enter(fx, P.adminA);
    const texts: string[] = [];
    for (const p of PAGES) {
      settings!.refuse({ method: 'GET', type: p.type, status: 500 });
      await open(fx, p, { expectFailure: true });
      texts.push(await main(page).innerText());
      if (p.save) {
        await open(fx, p);
        await change(page, p, lastRead(settings!, p.type).answer.data);
        settings!.refuse({ method: 'PUT', status: 500 });
        await saveBtn(page, p).click();
        await expect(main(page).getByText(W.saveFail, { exact: true })).toBeVisible();
        texts.push(await main(page).innerText());
      }
    }
    for (const t of texts) for (const w of NEVER) expect(t.includes(w), `"${w}" never shows`).toBe(false);
  });
});

// ================================================================ AC-14 pepla-dev

test.describe('AC-14 pepla-dev', () => {
  test.skip(!ON_DEV, 'AC-14 runs on pepla-dev only.');

  test('AC-14 @pepla-dev The dev Admin login (E2E_TF) opens Seniority levels and saves; the Recruiter login\'s forced PUT is 403; the B HR login is sent away from /hire/settings/stages', async ({ page, signIn }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-1280', 'pepla-dev: once, at one width.');
    test.setTimeout(5 * 60_000);
    const env = (k: string) => process.env[k] ?? '';
    const login = (p: string) => ({ email: env(`${p}_EMAIL`), password: env(`${p}_PASSWORD`) });
    const admin = login('E2E_TF');
    const recruiter = login('E2E_HR');
    const hrB = login('E2E_HR_B');
    for (const [k, l] of Object.entries({ E2E_TF: admin, E2E_HR: recruiter, E2E_HR_B: hrB })) expect(l.email && l.password, `${k}_EMAIL and _PASSWORD are set`).toBeTruthy();
    // The Admin: open Seniority levels, change one label and save, then put it back and save (D-T-232.9). The labels end as they were.
    await signIn.open();
    await signIn.signInAs(admin);
    await expect(page).not.toHaveURL(/\/sign-in/);
    const p = pageDef('seniority-levels');
    await page.goto(`/hire/settings/${p.path}`);
    await expect(h1(page)).toHaveText(p.title);
    const firstField = main(page).locator('tbody input').first();
    await expect(firstField).toBeVisible();
    await expect(main(page).getByText(W.loadFail, { exact: true })).toHaveCount(0);
    const versionText = (await badge(page).count()) ? await badge(page).locator('.pp-config-version__version').innerText() : null;
    const before = versionText ? Number(versionText.replace(/\D+/g, '')) : 0;
    const label = await firstField.inputValue();
    await firstField.fill(label.length < 40 ? `${label}x` : `${label.slice(0, 39)}${label.endsWith('y') ? 'z' : 'y'}`);
    await saveBtn(page, p).click();
    await expect(main(page).getByText(W.saved, { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(badge(page).locator('.pp-config-version__version')).toHaveText(`Version ${before + 1}`);
    await firstField.fill(label);
    await saveBtn(page, p).click();
    await expect(badge(page).locator('.pp-config-version__version'), 'the badge reads two more than before (or Version 2 when nothing was saved)').toHaveText(`Version ${before + 2}`, { timeout: 30_000 });
    await expect(firstField, 'the same labels as before').toHaveValue(label);
    // The Recruiter: a forced PUT is refused.
    const { region, clientId } = devEnv();
    const token = async (l: { email: string; password: string }) => {
      const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
        data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: l.email, PASSWORD: l.password } }),
      });
      expect(r.status(), 'signs in at Cognito').toBe(200);
      return ((await r.json()) as any).AuthenticationResult.IdToken as string;
    };
    // As rec-12 AC-9 finds it: the TalentFlow API address written for pepla-dev in hr-portal's environment.ts.
    const oldEnv = join(__dirname, '..', '..', '..', 'hr-portal', 'src', 'environments', 'environment.ts');
    const tfApi = (/talentFlow\s*:\s*\{[^}]*?apiUrl\s*:\s*['"`]([^'"`]+)['"`]/s.exec(existsSync(oldEnv) ? readFileSync(oldEnv, 'utf8') : '')?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
    expect(tfApi, 'the TalentFlow API address is written for pepla-dev').toMatch(/^https:\/\/[^/]+\.execute-api\./);
    const rt = await token(recruiter);
    const read = await page.request.get(`${tfApi}/v1/config?configType=SENIORITY_PROFILES&active=true`, { headers: { Authorization: `Bearer ${rt}` } });
    expect(read.status(), 'the Recruiter still reads').toBe(200);
    const body = (await read.json()) as any;
    const forced = await page.request.put(`${tfApi}/v1/config/SENIORITY_PROFILES`, {
      headers: { Authorization: `Bearer ${rt}`, 'content-type': 'application/json' },
      data: JSON.stringify({ configType: 'SENIORITY_PROFILES', data: body.data, expected_version: body.version ?? 0 }),
    });
    expect(forced.status(), 'a forced PUT by the Recruiter answers 403').toBe(403);
    // Company B's HR login is sent to its first page.
    await forgetSignIn(page);
    await signIn.open();
    await signIn.signInAs(hrB);
    await expect(page).not.toHaveURL(/\/sign-in/);
    const first = pathOf(page);
    await page.goto('/hire/settings/stages');
    await expect.poll(() => pathOf(page), { message: 'B\'s HR login is sent to its first page' }).toBe(first);
  });
});
