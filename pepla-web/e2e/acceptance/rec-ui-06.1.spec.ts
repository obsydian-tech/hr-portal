import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { ON_DEV } from './support/fixtures';
import { forgetSignIn } from './support/sign-in-again';
import { closeNav, navHeadings, openNav as openNavOnce } from './support/mod-02/shell-snapshot';
import { COMPANY_ID, drawsIcon, expect, quiet, signInAs, test as base, watchErrors, type Who } from './support/rec-ui/harness';
import { SettingsFake, realDefaults, type SettingsCall } from './support/rec-ui-06/settings-fake';
import { ADMINS_A, KEPT_OUT, P, PAGES, clear, seed } from './support/rec-ui-06/world';
import { KIT_FLAGS } from './support/rec-ui-06.1/kit';
import { addedRules, engineRows, validates } from './support/rec-ui-06.1/engine';
import {
  A_VERSION, B_VERSION, CHANGED_VERSION, NEVER_FLAGS, NINE_VERSION, ONE_QUIET_VERSION, REORDERED_VERSION, ROWS_A, ROWS_B, ROWS_CHANGED, ROWS_NINE_DEFAULT_LIMITS,
  ROWS_ONE_QUIET, ROWS_REORDERED, SLA_B, rowsStandard, rulesA, rulesB, rulesChanged, rulesNine, rulesOneQuiet, rulesReordered, standard, type Expect,
} from './support/rec-ui-06.1/world';

/**
 * REC-UI-06 step B · the Flags page at /hire/settings/flags (Jira NH-232, epic NH-223). Tier red. Child lock acceptance-lock/rec-ui-06.1 on
 * top of acceptance-lock/rec-ui-06 (step A, merged in PR 607).
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-232.md rule 8 and B-1 to B-7, with the checked flags map
 * onboarding-cards/specs/NH-232-flags-map.md (round 2 PASS, its three amber additions A-1 to A-3 written in before these tests).
 * The test writer's own choices (D-T-232B.1 to .8): cards/rec-ui-06.1.md.
 *
 * Same fakes as step A: the Recruitment harness (sign-in, modules, Hire routes) and support/rec-ui-06/settings-fake.ts for
 * GET /v1/config and PUT /v1/config/{configType}; this file only puts INTELLIGENCE_RULES and Time limits in it. The real save check of
 * lambda/shared/recruitment-settings.mjs judges every save the page sends (support/rec-ui-06.1/engine.ts). B-7 runs on pepla-dev only and
 * saves nothing. Nothing here calls AWS, Bedrock or any paid AI, and no step sends an email.
 *
 * This lock also moves rec-ui-06 AC-1 (the group now holds Flags in the kit's place: eight entries, not seven).
 */

// ---------------------------------------------------------------- fixtures

type Fx = { settings: SettingsFake | null };
const test = base.extend<Fx>({
  settings: [
    // After `hire`: a route added later answers first, so /v1/config is this card's fake, not the harness's.
    async ({ context, cognito, modules, hire: _hire }, use) => {
      if (ON_DEV) return use(null);
      modules!.answers.B = ['onboarding', 'recruitment']; // B has Recruitment on; C has nothing.
      const fake = new SettingsFake((email) => cognito!.subOf(email));
      seed(fake); // step A's live settings: A's Time limits hold quietAfterDays 6 and strongScoreAtLeast 4.5
      fake.put('A', 'INTELLIGENCE_RULES', A_VERSION, { rules: rulesA() });
      fake.put('B', 'INTELLIGENCE_RULES', B_VERSION, { rules: rulesB() });
      fake.put('B', 'SLA_THRESHOLDS', SLA_B.version, SLA_B.data);
      await fake.install(context);
      await use(fake);
    },
    { auto: true },
  ],
});

const phone = () => test.info().project.name === 'phone-390';
const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');

// ---------------------------------------------------------------- the words (kit admin-settings.html "Intelligence rules" at the synced ref, and CHAT-03's three lines)

const W = {
  group: 'Recruitment settings',
  title: 'Flags',
  path: 'flags',
  icon: 'zap',
  loadFail: 'We could not load this setting. Try again.',
  saveFail: 'We could not save your change. Try again.',
  saved: 'Saved.',
  save: 'Save changes', // the kit's save button on the other settings screens (D-T-232B.1)
  live: 'Live',
  columns: ['Flag', 'Threshold', 'Shown to', 'On'],
};
const TYPE = 'INTELLIGENCE_RULES';
const count = (n: number, m: number) => `${n} flags, ${m} on`;
const onOf = (rows: Expect[]) => rows.filter((r) => r[3]).length;

// ---------------------------------------------------------------- small helpers

const pathOf = (page: Page) => new URL(page.url()).pathname;
async function openNav(page: Page): Promise<void> {
  if ((await page.locator('pp-side-navigation').getAttribute('data-open')) === 'true') return;
  await openNavOnce(page);
}
const main = (page: Page) => page.locator('main');
const h1 = (page: Page) => main(page).locator('h1');
const badge = (page: Page) => main(page).locator('.pp-config-version');
const saveBtn = (page: Page) => main(page).getByRole('button', { name: W.save, exact: true });
const table = (page: Page) => main(page).locator('table');
const bodyRows = (page: Page) => main(page).locator('tbody tr');
const switchOf = (page: Page, title: string) => main(page).getByRole('switch', { name: title, exact: true });
const countLine = (page: Page) => main(page).getByText(/^\s*\d+ flags?, \d+ on\s*$/);
const section = (page: Page, heading: string) => page.locator('pp-side-navigation ul.pp-side-navigation__section').filter({ has: page.locator('.pp-side-navigation__heading', { hasText: new RegExp(`^\\s*${heading}\\s*$`) }) });
const clone = <T>(v: T): T => structuredClone(v);
/** The stored rules with one rule's `enabled` set: every other rule and key, and the key order, as stored. */
const flip = (rules: any[], id: string, enabled: boolean) => rules.map((r) => (r.id === id ? { ...r, enabled } : r));
/** The built-in copy of an added gone-quiet rule, with `enabled` as given. */
const added = (id: string, enabled = true) => ({ ...addedRules().find((r) => r.id === id)!, enabled });

type Ctx = { page: Page; signIn: any; cognito: any; modules: any; hire: any; settings: SettingsFake | null };

async function enter(fx: Ctx, who: Who): Promise<void> {
  fx.settings?.assign(who);
  await signInAs(fx.signIn, fx.cognito, fx.modules, fx.hire, who);
  await expect(fx.page).toHaveURL(who.lands!);
  await expect(fx.page.locator('main h1').first()).toBeVisible();
}

/** Opens Flags by its address and waits until its read is answered and the table (or the failure line) is drawn. */
async function open(fx: Ctx, opts: { expectFailure?: boolean } = {}): Promise<void> {
  const before = fx.settings!.reads(TYPE).length;
  await fx.page.goto(`/hire/settings/${W.path}`);
  await expect(h1(fx.page)).toHaveText(W.title);
  await expect.poll(() => fx.settings!.reads(TYPE).length, { message: 'Flags reads INTELLIGENCE_RULES' }).toBeGreaterThan(before);
  if (opts.expectFailure) await expect(main(fx.page).getByText(W.loadFail, { exact: true })).toBeVisible();
  else await expect(bodyRows(fx.page).first()).toBeVisible();
  await quiet(fx.page);
}

/** Every row as drawn: the Flag cell, the Threshold cell, the role words in the Shown to cell, and the switch. */
async function drawn(page: Page): Promise<Expect[]> {
  return bodyRows(page).evaluateAll((trs) => trs.map((tr) => {
    const td = [...tr.querySelectorAll(':scope > td')];
    const text = (el: Element | undefined) => ((el as HTMLElement | undefined)?.innerText ?? '').replace(/\s+/g, ' ').trim();
    const roles = [...(td[2]?.querySelectorAll('.pp-role__text') ?? [])].map((r) => text(r));
    const sw = td[3]?.querySelector('input[role="switch"]') as HTMLInputElement | null;
    return [text(td[0]), text(td[1]), roles, !!sw?.checked] as [string, string, string[], boolean];
  }));
}

/** Checks the whole table against the expected rows, cell by cell, and the line "{n} flags, {m} on". */
async function expectRows(page: Page, rows: Expect[], what: string): Promise<void> {
  await expect(bodyRows(page), `${what}: one row per listed flag`).toHaveCount(rows.length);
  expect(await drawn(page), `${what}: Flag, Threshold, Shown to and On, row by row, in the engine's order`).toEqual(rows);
  for (const [i, [title, , roles, on]] of rows.entries()) {
    const tr = bodyRows(page).nth(i);
    const cell = tr.locator(':scope > td').nth(2);
    if (roles.length) {
      // The kit draws the roles as a role list named "{flag} is shown to", HR with user-cog and Hiring manager with user-plus.
      await expect(cell.locator('ul.pp-role-group'), `${what}, ${title}: one role list`).toHaveCount(1);
      await expect(cell.locator('ul.pp-role-group')).toHaveAttribute('aria-label', `${title} is shown to`);
      expect((await cell.innerText()).replace(/\s+/g, ' ').trim(), `${what}, ${title}: Shown to holds only the role words`).toBe(roles.join(' '));
      for (const [n, r] of roles.entries()) expect(await drawsIcon(cell.locator('.pp-role').nth(n), r === 'HR' ? 'user-cog' : 'user-plus'), `${what}, ${title}: ${r} draws the kit's icon`).toBe(true);
    } else {
      await expect(cell.locator('.pp-role'), `${what}, ${title}: Shown to is empty`).toHaveCount(0);
      expect((await cell.innerText()).trim(), `${what}, ${title}: Shown to has no text`).toBe('');
    }
    // The switch: named by the flag, its state as stored, and the kit's visible word for it.
    await expect(switchOf(page, title), `${what}, ${title}: one switch named by the flag`).toHaveCount(1);
    await expect(switchOf(page, title)).toBeChecked({ checked: on });
    const seen = await tr.locator(':scope > td').nth(3).evaluate((td) => { const c = td.cloneNode(true) as HTMLElement; c.querySelectorAll('.pp-visually-hidden').forEach((e) => e.remove()); return (c.textContent ?? '').replace(/\s+/g, ' ').trim(); });
    expect(seen, `${what}, ${title}: the On cell shows ${on ? 'On' : 'Off'} (the flag's name is hidden, as the kit draws it)`).toBe(on ? 'On' : 'Off');
  }
  await expect(countLine(page), `${what}: the count line`).toHaveText(count(rows.length, onOf(rows)));
}

/** The one save the page sent, checked as rule 4 says: the path, the body's keys, the type and the version. */
function expectPut(c: SettingsCall, version: number, what: string): void {
  expect(c.method).toBe('PUT');
  expect(c.path, `${what}: PUT /v1/config/${TYPE}`).toMatch(new RegExp(`/v1/config/${TYPE}$`));
  expect(Object.keys(c.body ?? {}).sort(), `${what}: the body is { configType, data, expected_version }`).toEqual(['configType', 'data', 'expected_version']);
  expect(c.body.configType).toBe(TYPE);
  expect(c.body.expected_version, `${what}: expected_version is the version read`).toBe(version);
  expect(Object.keys(c.body.data), `${what}: the setting holds only "rules" (the real save check refuses anything else)`).toEqual(['rules']);
  expect(validates(c.body.data), `${what}: the real save check of recruitment-settings.mjs takes it`).toBe(true);
}

/** No company id, company key or company header anywhere in a request (rule 10). */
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

/** Presses Save once and waits for "Saved."; returns the one PUT it sent. */
async function saveOnce(fx: Ctx, what: string): Promise<SettingsCall> {
  const n = fx.settings!.saves().length;
  await saveBtn(fx.page).click();
  await expect(main(fx.page).getByText(W.saved, { exact: true }), `${what}: "Saved."`).toBeVisible();
  await quiet(fx.page);
  const sent = fx.settings!.saves().slice(n);
  expect(sent, `${what}: one press, one request`).toHaveLength(1);
  return sent[0]!;
}

// ================================================================ B-1 Admin only

test.describe('B-1 Admin only', () => {
  test.beforeEach(noBackendOnly);

  for (const who of [...ADMINS_A, P.adminB]) {
    test(`B-1 ${who.full} (${who.groups.join(', ')}, company ${who.company}) sees Flags in the Recruitment settings group in the kit's place, with its icon, and it opens the Flags page`, async ({ page, signIn, cognito, modules, hire, settings }) => {
      const fx = { page, signIn, cognito, modules, hire, settings };
      await enter(fx, who);
      await openNav(page);
      expect(await navHeadings(page)).toContain(W.group);
      const items = section(page, W.group).locator('a.pp-side-navigation__item');
      // The kit's order of the group, kept to the built pages (step A's seven and Flags): Flags sits between Time limits and Mood scale.
      const built = KIT_FLAGS.group.filter((g) => [...PAGES.map((p) => p.title), W.title].includes(g.label));
      expect(built.map((g) => g.label), 'the kit places Flags after Time limits and before Mood scale').toEqual(['Stages', 'Seniority levels', 'Interviews per level', 'What the panel scores', 'Not hired', 'Time limits', 'Flags', 'Mood scale']);
      await expect(items, 'the group holds the built pages in the kit\'s order').toHaveText(built.map((g) => g.label));
      const entry = items.nth(built.findIndex((g) => g.label === W.title));
      await expect(entry).toHaveAttribute('href', `/hire/settings/${W.path}`);
      expect(await drawsIcon(entry, W.icon), 'Flags draws the kit\'s icon zap').toBe(true);
      expect(await page.locator(`pp-side-navigation a[href="/hire/settings/${W.path}"]`).count(), 'one link to Flags in the sidebar').toBe(1);
      await entry.click();
      await expect.poll(() => pathOf(page)).toBe(`/hire/settings/${W.path}`);
      await expect(h1(page)).toHaveText(W.title);
      await expect(bodyRows(page).first()).toBeVisible();
    });
  }

  test('B-1 A Recruiter, HR, a hiring manager, an Employee and company C\'s Admin have no Flags link; /hire/settings/flags sends each to their own first page and no /v1/config request is made', async ({ page, signIn, cognito, modules, hire, settings }) => {
    test.setTimeout(180_000);
    const fx = { page, signIn, cognito, modules, hire, settings };
    for (const who of KEPT_OUT) {
      await forgetSignIn(page);
      await enter(fx, who);
      await openNav(page);
      expect(await page.locator(`a[href="/hire/settings/${W.path}"]`).count(), `${who.full}: no link to Flags`).toBe(0);
      const before = settings!.real.length;
      await page.goto(`/hire/settings/${W.path}`);
      await expect.poll(() => pathOf(page), { message: `${who.full} is sent to ${who.lands}` }).toBe(who.lands);
      await expect(page.locator('main h1').first()).toBeVisible();
      await expect(page.getByRole('switch', { name: 'Panel split on {name}', exact: true })).toHaveCount(0);
      await quiet(page);
      expect(settings!.real.slice(before).map((c) => `${c.method} ${c.path}?${new URLSearchParams(c.query)}`), `${who.full}: no /v1/config request`).toEqual([]);
    }
  });

  test('B-1 A signed-out visitor asking for /hire/settings/flags is sent to sign in, and no /v1/config request is made', async ({ page, settings }) => {
    await page.goto(`/hire/settings/${W.path}`);
    await expect.poll(() => pathOf(page)).toBe('/sign-in');
    await quiet(page);
    expect(settings!.real, 'no /v1/config request').toEqual([]);
  });
});

// ================================================================ B-2 Title, badge, count

test.describe('B-2 Title, badge and the count line', () => {
  test.beforeEach(noBackendOnly);

  test('B-2 Breadcrumb, title "Flags", no description line, "Version n" and "Live" from the read, "{n} flags, {m} on" counting the listed rows; no "Published by", no "Compare"; Save disabled until a switch moves', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    await enter(fx, P.adminA);
    await open(fx);
    await expect(main(page).locator('.pp-breadcrumbs .pp-breadcrumbs__item'), 'breadcrumb Recruitment settings > Flags').toHaveText([W.group, W.title]);
    await expect(h1(page)).toHaveText(W.title);
    await expect(main(page).locator('.pp-page-header__description'), 'the kit draws no description line on Flags').toHaveCount(0);
    await expect(badge(page), 'one version badge').toHaveCount(1);
    await expect(badge(page)).toHaveClass(/pp-config-version--boxed/);
    await expect(badge(page).locator('.pp-config-version__version')).toHaveText(`Version ${A_VERSION}`);
    await expect(badge(page).locator('.pp-lozenge')).toHaveText(W.live);
    // Thirteen stored rules: one retired and one with no kit title are not listed, so the count is over the eleven listed rows.
    await expect(countLine(page), 'the count line counts the listed rows, two of them off').toHaveText(count(11, 9));
    const text = await main(page).innerText();
    expect(text, 'no "Published by" (G-20)').not.toContain('Published by');
    expect(text, 'no "Compare" (U-19)').not.toContain('Compare');
    await expect(saveBtn(page), 'Save is drawn').toBeVisible();
    await expect(saveBtn(page), 'Save is disabled until a switch moves').toBeDisabled();
    await switchOf(page, 'Missed interview').click();
    await expect(saveBtn(page), 'a switch enables Save').toBeEnabled();
    expect(settings!.saves(), 'opening and switching saves nothing').toEqual([]);
    await openNav(page);
    await expect(page.locator('pp-side-navigation a.pp-side-navigation__item').filter({ hasText: /^\s*Back to Today\s*$/ }), 'the Admin frame\'s "Back to Today" is in the sidebar').toHaveCount(1);
    await closeNav(page);
  });

  test('B-2 Nothing saved: no badge, the Standard pack\'s eleven flags all on, and a Save sends expected_version 0 with the pack\'s rules and only the switched one changed', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    delete settings!.store.A[TYPE];
    await enter(fx, P.adminA);
    await open(fx);
    expect(settings!.reads(TYPE).at(-1)!.answer.version, 'the fake answered "nothing saved"').toBeNull();
    await expect(badge(page), 'no badge when nothing is saved').toHaveCount(0);
    await expectRows(page, rowsStandard('6 days with no contact', '4.5 out of 5, strong'), 'nothing saved, A\'s Time limits');
    await switchOf(page, 'Waiting too long in {stage}').click();
    const put = await saveOnce(fx, 'first save');
    expectPut(put, 0, 'first save');
    expect(put.body.data, 'the pack with only that rule switched off').toEqual({ rules: flip(standard(), 'RULE-SLA-002', false) });
    await expect(badge(page).locator('.pp-config-version__version'), 'the badge appears with the answer\'s version').toHaveText('Version 1');
    await expect(countLine(page)).toHaveText(count(11, 10));
  });

  test('B-2 A failed read of the rules or of the Time limits shows "We could not load this setting. Try again." with no table, no switch, no badge and no Save', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    await enter(fx, P.adminA);
    const CASES: Array<[string, Record<string, unknown>]> = [
      [TYPE, { status: 500 }], [TYPE, { abort: true }], [TYPE, { status: 403 }], ['SLA_THRESHOLDS', { status: 500 }], ['SLA_THRESHOLDS', { abort: true }],
    ];
    for (const [type, how] of CASES) {
      settings!.refuse({ method: 'GET', type, ...how, once: false });
      await open(fx, { expectFailure: true });
      const what = `${type} read failed (${JSON.stringify(how)})`;
      await expect(table(page), `${what}: no table`).toHaveCount(0);
      await expect(main(page).getByRole('switch'), `${what}: no switch`).toHaveCount(0);
      await expect(badge(page), `${what}: no badge`).toHaveCount(0);
      await expect(countLine(page), `${what}: no count line`).toHaveCount(0);
      await expect(saveBtn(page), `${what}: no Save`).toHaveCount(0);
      settings!.lift();
    }
    expect(settings!.saves(), 'nothing is saved').toEqual([]);
  });
});

// ================================================================ B-3 Rows are the engine's rules with a kit title

test.describe('B-3 Rows are the rules the engine runs', () => {
  test.beforeEach(noBackendOnly);

  test('B-3 The table has the columns Flag, Threshold, Shown to and On (no Actions); rows are the stored rules the engine runs, in stored order, titled with the kit\'s words; a retired rule and a rule with no kit title are not listed', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    await enter(fx, P.adminA);
    await open(fx);
    await expect(table(page), 'one table').toHaveCount(1);
    await expect(table(page).locator('thead th'), 'four columns, no Actions column (no edit screen, K-2)').toHaveText(W.columns);
    await expect(table(page).locator('caption'), 'the kit\'s hidden caption').toHaveText(W.title);
    await expect(main(page).locator('.pp-card__title'), 'the card is titled Flags').toHaveText(W.title);
    await expect(main(page).getByRole('button', { name: /^Edit/ }), 'no Edit buttons').toHaveCount(0);
    await expectRows(page, ROWS_A, 'company A');
    const text = await main(page).innerText();
    for (const w of NEVER_FLAGS) expect(text.includes(w), `"${w}" is never shown`).toBe(false);
  });

  test('B-3 A company whose saved version lacks the two gone-quiet rules still lists them, after its own rules: "11 flags, 11 on"', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    settings!.put('A', TYPE, NINE_VERSION, { rules: rulesNine() });
    const { quietAfterDays: _q, strongScoreAtLeast: _s, ...noQuiet } = settings!.store.A['SLA_THRESHOLDS']!.data;
    settings!.put('A', 'SLA_THRESHOLDS', 9, noQuiet);
    await enter(fx, P.adminA);
    await open(fx);
    await expectRows(page, ROWS_NINE_DEFAULT_LIMITS, 'a company saved before the gone-quiet rules');
    await expect(countLine(page)).toHaveText(count(11, 11));
  });

  test('B-3 A company holding "{name} has gone quiet" but not "Strong candidate going quiet" lists its own gone-quiet rule as stored and the missing one after its rules: "11 flags, 10 on"', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    settings!.put('A', TYPE, ONE_QUIET_VERSION, { rules: rulesOneQuiet() });
    await enter(fx, P.adminA);
    await open(fx);
    await expectRows(page, ROWS_ONE_QUIET, 'a company with one gone-quiet rule');
    await expect(countLine(page)).toHaveText(count(11, 10));
  });
});

// ================================================================ B-4 Threshold and Shown to

test.describe('B-4 Threshold and Shown to', () => {
  test.beforeEach(noBackendOnly);

  test('B-4 A company with changed rules: Shown to comes from each row\'s own saved roles (HR first, empty when a target has no kit word); Threshold only while the conditions equal the Standard pack\'s, else empty', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    settings!.put('A', TYPE, CHANGED_VERSION, { rules: rulesChanged() });
    await enter(fx, P.adminA);
    await open(fx);
    await expectRows(page, ROWS_CHANGED, 'changed rules');
  });

  test('B-4 The Standard pack\'s conditions read back with their keys in another order still count as the pack\'s: every Threshold is filled', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    settings!.put('A', TYPE, REORDERED_VERSION, { rules: rulesReordered() });
    await enter(fx, P.adminA);
    await open(fx);
    const read = settings!.reads(TYPE).at(-1)!.answer.data.rules;
    expect(Object.keys(read[0].conditions[0]), 'the fake answered the keys in the other order').toEqual(['value', 'operator', 'signal']);
    await expectRows(page, ROWS_REORDERED, 'keys in another order');
  });

  const LIMITS: Array<[string, Record<string, unknown> | null, string, string]> = [
    ['A\'s live Time limits (6 and 4.5)', {}, '6 days with no contact', '4.5 out of 5, strong'],
    ['a Time limits version without quietAfterDays and strongScoreAtLeast', { quietAfterDays: undefined, strongScoreAtLeast: undefined }, '5 days with no contact', '4 out of 5, strong'],
    ['one day and a score with one decimal', { quietAfterDays: 1, strongScoreAtLeast: 3.5 }, '1 day with no contact', '3.5 out of 5, strong'],
    ['other whole numbers', { quietAfterDays: 21, strongScoreAtLeast: 5 }, '21 days with no contact', '5 out of 5, strong'],
    ['values that are not numbers (the engine uses its defaults)', { quietAfterDays: '7', strongScoreAtLeast: null }, '5 days with no contact', '4 out of 5, strong'],
    ['no Time limits saved (the Standard pack: 5 and 4.0)', null, '5 days with no contact', '4 out of 5, strong'],
  ];
  for (const [name, change, quietText, strongText] of LIMITS) {
    test(`B-4 Gone-quiet numbers from ${name}: "${quietText}" and "${strongText}"`, async ({ page, signIn, cognito, modules, hire, settings }) => {
      const fx = { page, signIn, cognito, modules, hire, settings };
      const live = clone(settings!.store.A['SLA_THRESHOLDS']!);
      if (change === null) delete settings!.store.A['SLA_THRESHOLDS'];
      else {
        const data = { ...live.data, ...change };
        for (const k of Object.keys(change)) if (change[k] === undefined) delete data[k];
        settings!.put('A', 'SLA_THRESHOLDS', live.version, data);
      }
      await enter(fx, P.adminA);
      await open(fx);
      const rows = await drawn(page);
      expect(rows.find((r) => r[0] === '{name} has gone quiet')?.[1], 'the gone-quiet row').toBe(quietText);
      expect(rows.find((r) => r[0] === 'Strong candidate going quiet')?.[1], 'the strong-candidate row').toBe(strongText);
      expect(await settings!.reads('SLA_THRESHOLDS').length, 'the page read the Time limits').toBeGreaterThan(0);
      const text = await main(page).innerText();
      expect(text, 'never the kit\'s sample number').not.toContain('14 days');
    });
  }
});

// ================================================================ B-5 One switch, one change (safety line)

test.describe('B-5 A save changes only the switched rule (safety line)', () => {
  test.beforeEach(noBackendOnly);

  test('B-5 Company A: switching one rule on sends the stored rules exactly, in stored order, with that rule\'s `enabled` the only change (retired rule, untitled rule, `supersedes`, `description`, `category` and `action.priority` kept)', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    await enter(fx, P.adminA);
    await open(fx);
    await switchOf(page, 'Missed interview').click();
    await expect(switchOf(page, 'Missed interview')).toBeChecked();
    const put = await saveOnce(fx, 'A');
    expectPut(put, A_VERSION, 'A');
    const want = { rules: flip(rulesA(), 'RULE-MISSED-001', true) };
    expect(put.body.data, 'the stored rules with only Missed interview switched on').toEqual(want);
    expect(JSON.stringify(put.body.data), 'every rule and key in stored order, as read').toBe(JSON.stringify(want));
    expect(settings!.saves().map((c) => c.path.split('/').pop()), 'one save, of the rules only (the Time limits are never saved here)').toEqual([TYPE]);
    await expect(badge(page).locator('.pp-config-version__version')).toHaveText(`Version ${A_VERSION + 1}`);
    await expect(countLine(page)).toHaveText(count(11, 10));
    await expect(switchOf(page, 'Missed interview'), 'after the save the switch stays on').toBeChecked();
  });

  test('B-5 Company A: two switches and one save change both rules and nothing else', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    await enter(fx, P.adminA);
    await open(fx);
    await switchOf(page, 'Panel split on {name}').click();
    await switchOf(page, '{name} has gone quiet').click();
    const put = await saveOnce(fx, 'two switches');
    expectPut(put, A_VERSION, 'two switches');
    const want = { rules: flip(flip(rulesA(), 'RULE-PANEL-001', false), 'RULE-QUIET-001', false) };
    expect(JSON.stringify(put.body.data)).toBe(JSON.stringify(want));
  });

  test('B-5 A company missing the gone-quiet rules: switching another rule off saves its stored rules (retired and untitled kept, in order), then both built-in gone-quiet copies on', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    settings!.put('A', TYPE, NINE_VERSION, { rules: rulesNine() });
    await enter(fx, P.adminA);
    await open(fx);
    await switchOf(page, 'Panel split on {name}').click();
    const put = await saveOnce(fx, 'nine');
    expectPut(put, NINE_VERSION, 'nine');
    const stored = flip(rulesNine(), 'RULE-PANEL-001', false);
    expect(put.body.data, 'stored rules, then RULE-QUIET-001 and RULE-QUIETSTRONG-001 as built in').toEqual({ rules: [...stored, added('RULE-QUIET-001'), added('RULE-QUIETSTRONG-001')] });
    expect(JSON.stringify(put.body.data.rules.slice(0, stored.length)), 'the stored part exactly as read').toBe(JSON.stringify(stored));
  });

  test('B-5 A company missing the gone-quiet rules: switching an added gone-quiet rule off saves its built-in copy with enabled false, and the other built-in copy on', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    settings!.put('A', TYPE, NINE_VERSION, { rules: rulesNine() });
    await enter(fx, P.adminA);
    await open(fx);
    await switchOf(page, '{name} has gone quiet').click();
    const put = await saveOnce(fx, 'added rule off');
    expectPut(put, NINE_VERSION, 'added rule off');
    expect(put.body.data).toEqual({ rules: [...rulesNine(), added('RULE-QUIET-001', false), added('RULE-QUIETSTRONG-001')] });
    expect(JSON.stringify(put.body.data.rules.slice(0, rulesNine().length)), 'the stored part exactly as read').toBe(JSON.stringify(rulesNine()));
    await expect(countLine(page)).toHaveText(count(11, 10));
  });

  test('B-5 A company holding one gone-quiet rule: switching it on and the missing one off saves its stored rules (its own gone-quiet rule now on), then only the missing built-in copy, off', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    settings!.put('A', TYPE, ONE_QUIET_VERSION, { rules: rulesOneQuiet() });
    await enter(fx, P.adminA);
    await open(fx);
    await switchOf(page, '{name} has gone quiet').click();
    await switchOf(page, 'Strong candidate going quiet').click();
    const put = await saveOnce(fx, 'one gone-quiet rule');
    expectPut(put, ONE_QUIET_VERSION, 'one gone-quiet rule');
    const stored = flip(rulesOneQuiet(), 'RULE-QUIET-001', true);
    expect(put.body.data, 'stored rules, then only RULE-QUIETSTRONG-001 as built in, switched off').toEqual({ rules: [...stored, added('RULE-QUIETSTRONG-001', false)] });
    expect(JSON.stringify(put.body.data.rules.slice(0, stored.length)), 'the stored part exactly as read').toBe(JSON.stringify(stored));
    await expect(countLine(page)).toHaveText(count(11, 10));
  });

  test('B-5 Changed rules are saved as stored: a switch on a changed rule sends its own conditions and roles back, not the Standard pack\'s', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    settings!.put('A', TYPE, CHANGED_VERSION, { rules: rulesChanged() });
    await enter(fx, P.adminA);
    await open(fx);
    await switchOf(page, 'Decision needed on {name}').click();
    const put = await saveOnce(fx, 'changed');
    expectPut(put, CHANGED_VERSION, 'changed');
    const want = { rules: flip(rulesChanged(), 'RULE-DECISION-001', false) };
    expect(JSON.stringify(put.body.data)).toBe(JSON.stringify(want));
  });

  test('B-5 One press sends one PUT; the button is busy until the answer', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    await enter(fx, P.adminA);
    await open(fx);
    await switchOf(page, 'Offer expires {day}').click();
    settings!.refuse({ method: 'PUT', hold: true });
    await saveBtn(page).click();
    await expect.poll(() => settings!.saves().length).toBe(1);
    await expect(saveBtn(page)).toHaveAttribute('aria-busy', 'true');
    await saveBtn(page).click({ force: true }).catch(() => undefined);
    await saveBtn(page).dispatchEvent('click').catch(() => undefined);
    await page.waitForTimeout(300);
    expect(settings!.saves(), 'one press, one request').toHaveLength(1);
    settings!.release();
    await expect(main(page).getByText(W.saved, { exact: true })).toBeVisible();
    await expect(badge(page).locator('.pp-config-version__version')).toHaveText(`Version ${A_VERSION + 1}`);
    expect(settings!.store.A[TYPE]!.version).toBe(A_VERSION + 1);
  });

  const FAILS: Array<[string, { status?: number; body?: unknown; abort?: boolean }]> = [
    ['400 INVALID_SETTING', { status: 400, body: { error: 'Bad request', code: 'INVALID_SETTING' } }],
    ['403', { status: 403, body: { error: 'Forbidden' } }],
    ['409 STALE_VERSION', { status: 409, body: { error: 'Conflict', code: 'STALE_VERSION' } }],
    ['a network failure', { abort: true }],
  ];
  test('B-5 A 400, a 403, a 409 and a network failure each show "We could not save your change. Try again.", keep the switches as the Admin set them and keep the version', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    await enter(fx, P.adminA);
    for (const [name, how] of FAILS) {
      await open(fx);
      await switchOf(page, 'Missed interview').click();
      const n = settings!.saves().length;
      settings!.refuse({ method: 'PUT', ...how });
      await saveBtn(page).click();
      await expect(main(page).getByText(W.saveFail, { exact: true }), `${name}: the failure line`).toBeVisible();
      await expect(main(page).getByText(W.saved, { exact: true }), `${name}: not "Saved."`).toHaveCount(0);
      expect(settings!.saves().length - n, `${name}: one request`).toBe(1);
      await expect(switchOf(page, 'Missed interview'), `${name}: the switch stays as the Admin set it`).toBeChecked();
      await expect(badge(page).locator('.pp-config-version__version'), `${name}: the version does not move`).toHaveText(`Version ${A_VERSION}`);
      await expect(saveBtn(page), `${name}: Save can be pressed again`).toBeEnabled();
      expect(settings!.store.A[TYPE]!.version, `${name}: nothing was stored`).toBe(A_VERSION);
    }
  });
});

// ================================================================ Company B (rule 10)

test.describe('B-4 and rule 10 Company B', () => {
  test.beforeEach(noBackendOnly);

  test('Rule 10: B\'s Admin sees B\'s rules, numbers and version only, and B\'s save changes B\'s row, never A\'s; no request carries a company', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    await enter(fx, P.adminB);
    await open(fx);
    await expect(badge(page).locator('.pp-config-version__version')).toHaveText(`Version ${B_VERSION}`);
    await expectRows(page, ROWS_B, 'company B');
    const text = await main(page).innerText();
    for (const w of ['6 days with no contact', '4.5 out of 5, strong', `Version ${A_VERSION}`]) expect(text, `nothing of A's ("${w}")`).not.toContain(w);
    await switchOf(page, 'Panel split on {name}').click();
    const put = await saveOnce(fx, 'B');
    expectPut(put, B_VERSION, 'B');
    expect(put.body.data).toEqual({ rules: rulesB().map((r) => (r.id === 'RULE-PANEL-001' ? { ...r, enabled: true } : r)) });
    expect(settings!.store.B[TYPE]!.version, 'B\'s row moved').toBe(B_VERSION + 1);
    expect(settings!.store.A[TYPE], 'A\'s row is as it was').toEqual(expect.objectContaining({ version: A_VERSION, data: { rules: rulesA() } }));
    for (const c of settings!.real) {
      expect(companyIn(c), `${c.method} ${c.path}: no company in path, query, body or header`).toEqual([]);
      expect(c.raw.replace(/"authorization":"[^"]*"/i, ''), 'no tenant word anywhere').not.toMatch(/tenant/i);
      expect(c.company, 'every call was B\'s Admin\'s').toBe('B');
    }
  });

  test('Rule 10: A\'s Admin signs out and B\'s Admin signs in on the same tab with no reload: on Flags B never sees A\'s rows, while B\'s read is held or after it, and B\'s save holds only B\'s rules and leaves A\'s row as it was', async ({ page, signIn, cognito, modules, hire, settings }) => {
    test.setTimeout(120_000);
    const fx = { page, signIn, cognito, modules, hire, settings };
    const A_WORDS = ['6 days with no contact', '4.5 out of 5, strong', `Version ${A_VERSION}`, count(11, 9)];
    const signOut = async () => {
      await page.getByRole('button', { name: /^Your account/ }).click();
      await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
      await expect.poll(() => pathOf(page)).toBe('/sign-in');
    };
    await enter(fx, P.adminA);
    await open(fx);
    for (const w of A_WORDS) expect(await main(page).innerText(), `A sees their own ${w}`).toContain(w);
    await signOut();
    settings!.assign(P.adminB);
    if (cognito!.subOf(P.adminB.email) === undefined) cognito!.addAccount(P.adminB);
    modules!.assign(P.adminB.email, P.adminB.company);
    hire!.assign(P.adminB);
    await signIn.signInAs(P.adminB); // no goto, no reload
    await expect(page).toHaveURL(P.adminB.lands!);
    settings!.refuse({ method: 'GET', type: TYPE, hold: true });
    await openNav(page);
    await section(page, W.group).getByRole('link', { name: W.title, exact: true }).click();
    await expect.poll(() => pathOf(page)).toBe(`/hire/settings/${W.path}`);
    await expect(h1(page)).toHaveText(W.title);
    await page.waitForTimeout(600);
    let t = await main(page).innerText();
    for (const w of A_WORDS) expect(t, `while B's read is held, nothing of A's (${w})`).not.toContain(w);
    await expect(main(page).getByRole('switch'), 'no switch of A\'s while B\'s read is held').toHaveCount(0);
    settings!.release();
    await expect.poll(async () => main(page).innerText(), { message: 'B\'s own rows show' }).toContain('9 days with no contact');
    await quiet(page);
    t = await main(page).innerText();
    for (const w of A_WORDS) expect(t, `after B's read, nothing of A's (${w})`).not.toContain(w);
    await expectRows(page, ROWS_B, 'B after A signed out');
    // B saves on the same tab: the save holds B's own rules only, and A's row is untouched (lock check round 1, F-1).
    await switchOf(page, 'Panel split on {name}').click();
    const put = await saveOnce(fx, 'B after A signed out');
    expectPut(put, B_VERSION, 'B after A signed out');
    expect(put.company, 'the save was B\'s Admin\'s').toBe('B');
    expect(companyIn(put), 'no company in the save').toEqual([]);
    expect(JSON.stringify(put.body.data), 'B\'s own rules with one switch, nothing of A\'s').toBe(JSON.stringify({ rules: flip(rulesB(), 'RULE-PANEL-001', true) }));
    expect(settings!.store.A[TYPE], 'A\'s row is as it was').toEqual(expect.objectContaining({ version: A_VERSION, data: { rules: rulesA() } }));
    expect(settings!.store.B[TYPE]!.version, 'B\'s row moved on').toBe(B_VERSION + 1);
  });
});

// ================================================================ B-6 Phone, kit match and words

test.describe('B-6 Phone, kit match and words', () => {
  test.beforeEach(noBackendOnly);

  test('B-6 At 390 wide the title, badge, count line, every row (stacked), every switch and Save are visible and not under the top bar, with no sideways scroll; the drawer reaches Flags', async ({ page, signIn, cognito, modules, hire, settings }) => {
    test.skip(!phone(), 'Phone width only.');
    const fx = { page, signIn, cognito, modules, hire, settings };
    await enter(fx, P.adminA);
    const errors = watchErrors(page);
    await openNav(page);
    const link = section(page, W.group).getByRole('link', { name: W.title, exact: true });
    await link.scrollIntoViewIfNeeded();
    await expect(link, 'Flags can be reached in the drawer').toBeVisible();
    await link.click();
    await expect.poll(() => pathOf(page)).toBe(`/hire/settings/${W.path}`);
    await expect(bodyRows(page).first()).toBeVisible();
    await quiet(page);
    await expect(table(page), 'the table stacks on phones').toHaveClass(/pp-table--stack/);
    const top = (await page.locator('pp-top-navigation').boundingBox())!;
    const parts: Locator[] = [h1(page), badge(page), countLine(page), saveBtn(page)];
    for (const [title] of ROWS_A) parts.push(main(page).locator('tbody td').filter({ hasText: new RegExp(`^\\s*${title.replace(/[{}]/g, '\\$&')}\\s*$`) }), switchOf(page, title).locator('xpath=ancestor::td[1]'));
    for (const part of parts) {
      await part.scrollIntoViewIfNeeded();
      await expect(part).toBeVisible();
      const box = (await part.boundingBox())!;
      expect(box.width > 8 && box.height > 8, 'drawn at a size a person can see (not clipped to a pixel)').toBe(true);
      expect(box.y, 'not under the top bar').toBeGreaterThanOrEqual(top.y + top.height - 1);
      expect(box.x + box.width, 'inside the screen').toBeLessThanOrEqual(391);
    }
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(wide, 'no sideways scroll').toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  });

  const DS = join(__dirname, '..', '..', 'src', 'styles', 'design-system');
  const known = (): Set<string> => new Set(['components.css', 'tokens/base.css'].flatMap((f) => readFileSync(join(DS, f), 'utf8').match(/\.pp-[a-z0-9_-]+/g) ?? []).map((c: string) => c.slice(1)));
  const SKIP = [/^pp-gap-/, /^pp-inline/, /^pp-stack/, /--inline$/, /^pp-text(--|$)/, /^pp-grow/, /^pp-shrink$/];
  // What rule 3 and rule 8 leave out of the kit screen: "Published by" and "Compare" (with their button), and the Actions column's Edit buttons.
  const LEFT_OUT = [/^pp-config-version__meta$/, /^pp-config-version__actions$/, /^pp-button/, /^pp-table__actions$/];

  test('B-6 The app stays synced at the design system ref the kit was captured at', async () => {
    const sync = JSON.parse(readFileSync(join(DS, 'sync.json'), 'utf8')) as { ref: string };
    expect(sync.ref, 'a design system change needs the Flags screen captured again (a child lock)').toBe(KIT_FLAGS.ref);
  });

  test('B-6 Flags matches the kit screen "Intelligence rules" (less what the spec leaves out), uses only design system parts, and shows only kit words, the CHAT-03 lines and the company\'s numbers', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    await enter(fx, P.adminA);
    await open(fx);
    const screen = KIT_FLAGS.screens[phone() ? 'Intelligence rules (phone)' : 'Intelligence rules'];
    const found = await main(page).evaluate((el) => ({
      classes: [...new Set([el, ...el.querySelectorAll('*')].flatMap((e) => [...e.classList]).filter((c) => c.startsWith('pp-')))],
      other: [...new Set([...el.querySelectorAll('*')].flatMap((e) => [...e.classList]).filter((c) => !/^(pp-|ng-|lucide)/.test(c)))],
      styled: [...el.querySelectorAll('[style]')].filter((e) => !/^(--[\w-]+:[^;]*;?\s*)+$/.test(e.getAttribute('style') ?? '')).map((e) => e.tagName.toLowerCase()),
      styles: el.querySelectorAll('style').length,
      texts: (() => { const out: string[] = []; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); while (w.nextNode()) { const t = (w.currentNode.textContent ?? '').replace(/\s+/g, ' ').trim(); if (t) out.push(t); } return out; })(),
    }));
    const have = new Set(found.classes);
    expect((screen.main as readonly string[]).filter((c) => !have.has(c) && ![...SKIP, ...LEFT_OUT].some((re) => re.test(c))), 'classes the kit screen has and the page lacks').toEqual([]);
    const all = known();
    expect(found.classes.filter((c) => !all.has(c)), 'every pp-* class exists in the design system').toEqual([]);
    expect(found.other, 'no class outside the design system').toEqual([]);
    expect(found.styled, 'no style attribute that sets a look').toEqual([]);
    expect(found.styles, 'no style element').toBe(0);
    // The hidden parts of the kit's switch: the flag's name for screen readers, the visible On or Off hidden from them.
    for (const [title] of ROWS_A) {
      const label = switchOf(page, title).locator('xpath=ancestor::td[1]').locator('label.pp-toggle__label');
      await expect(label.locator('.pp-visually-hidden'), `${title}: the switch's name is hidden as the kit hides it`).toHaveText(title);
    }
    const kitWords = new Set(screen.words as readonly string[]);
    const ok = (t: string) => kitWords.has(t) || [W.loadFail, W.saveFail, W.saved, W.save].includes(t)
      || /^(Version \d+|\d+ flags?, \d+ on|1 day with no contact|\d+ days with no contact|[1-5](\.\d)? out of 5, strong)$/.test(t);
    expect(found.texts.filter((t) => !ok(t)), 'every piece of text is a kit string, a CHAT-03 line, "Save changes" or a count, version or number').toEqual([]);
    for (const t of found.texts) for (const w of NEVER_FLAGS) expect(t.includes(w), `"${w}" is never shown`).toBe(false);
  });

  test('B-6 The words after a failed read and a failed save: only the CHAT-03 lines, never the kit\'s sample rows or "Masked", "SLA"', async ({ page, signIn, cognito, modules, hire, settings }) => {
    const fx = { page, signIn, cognito, modules, hire, settings };
    await enter(fx, P.adminA);
    const texts: string[] = [];
    settings!.refuse({ method: 'GET', type: TYPE, status: 500 });
    await open(fx, { expectFailure: true });
    texts.push(await main(page).innerText());
    await open(fx);
    await switchOf(page, 'Missed interview').click();
    settings!.refuse({ method: 'PUT', status: 500 });
    await saveBtn(page).click();
    await expect(main(page).getByText(W.saveFail, { exact: true })).toBeVisible();
    texts.push(await main(page).innerText());
    for (const t of texts) for (const w of NEVER_FLAGS) expect(t.includes(w), `"${w}" never shows`).toBe(false);
  });
});

// ================================================================ B-7 pepla-dev

test.describe('B-7 pepla-dev', () => {
  test.skip(!ON_DEV, 'B-7 runs on pepla-dev only.');

  test('B-7 @pepla-dev The dev Admin login (E2E_TF) opens Flags and sees the rules the engine runs for its company, as the API\'s own answer gives them; it saves nothing', async ({ page, signIn }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-1280', 'pepla-dev: once, at one width.');
    test.setTimeout(3 * 60_000);
    const email = process.env['E2E_TF_EMAIL'] ?? '';
    const password = process.env['E2E_TF_PASSWORD'] ?? '';
    expect(email && password, 'E2E_TF_EMAIL and E2E_TF_PASSWORD are set').toBeTruthy();
    const writes: string[] = [];
    page.on('request', (r) => { if (/\/v1\/config(\/|\?|$)/.test(new URL(r.url()).pathname + new URL(r.url()).search) && !['GET', 'OPTIONS'].includes(r.method())) writes.push(`${r.method()} ${r.url()}`); });
    await signIn.open();
    await signIn.signInAs({ email, password });
    await expect(page).not.toHaveURL(/\/sign-in/);
    const answer = page.waitForResponse((r) => r.request().method() === 'GET' && /\/v1\/config$/.test(new URL(r.url()).pathname) && new URL(r.url()).searchParams.get('configType') === TYPE, { timeout: 60_000 });
    await page.goto(`/hire/settings/${W.path}`);
    await expect(h1(page)).toHaveText(W.title);
    const res = await answer;
    expect(res.status(), 'the rules read answers 200').toBe(200);
    const body = (await res.json()) as any;
    const stored = body.version === null ? body.defaults?.rules : body.data?.rules;
    expect(Array.isArray(stored), 'the answer holds the rules (saved, or the Standard pack in `defaults`)').toBe(true);
    const want = engineRows(stored);
    testInfo.annotations.push({ type: 'rows', description: `${want.length} rows from the API's answer (version ${body.version}); 11 expected on dev` });
    await expect(bodyRows(page).first()).toBeVisible({ timeout: 30_000 });
    await expect(main(page).getByText(W.loadFail, { exact: true })).toHaveCount(0);
    await expect(bodyRows(page), 'one row per rule the engine runs with a kit title').toHaveCount(want.length);
    const rows = await drawn(page);
    expect(rows.map((r) => [r[0], r[3]]), 'the titles and switches the API\'s rules give, in the engine\'s order').toEqual(want.map((r) => [r.title, r.enabled]));
    await expect(countLine(page)).toHaveText(count(want.length, want.filter((r) => r.enabled).length));
    await page.waitForTimeout(1000);
    expect(writes, 'the dev test saves nothing').toEqual([]);
  });
});
