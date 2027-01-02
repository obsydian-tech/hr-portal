import { expect, test } from '@playwright/test';
import { carriesNotes, siteGuard, type Guard } from './support/site-19/file-rules';
import { PLANNED } from './support/site-19/lists';

/**
 * SITE-19 · Finished site cards stop judging new site work (Jira NH-597; amber, standard lane). Notes: cards/site-19.md.
 * The rules of the thirteen older file checks, tried on made-up lists of changed files. No page is opened and no browser starts
 * (the plain Playwright test, not support/fixtures, which opens one for every test). That the older specs really call these rules is
 * proven on throwaway commits, not here (spec section 4): a test for it would pin the text of older files.
 */

const A = 'e2e/acceptance/', S = 'src/app/ds/site/';
const GUARDS: Guard[] = ['site-03', 'site-04', 'site-05'];
/** The ten finished cards, each with the page folder that used to wake it (site-07 and site-16 have none). */
const FINISHED: Record<string, string> = {
  'site-07': '', 'site-08': `${S}learn/learn.top.ts`, 'site-09': `${S}learn/recruitment/recruitment.page.ts`, 'site-10': `${S}learn/onboarding/onboarding.page.ts`,
  'site-11': `${S}learn/compliance/compliance.page.ts`, 'site-12': `${S}learn/leave/leave.page.ts`, 'site-13': `${S}learn/security/security.page.ts`,
  'site-14': `${S}learn/platform/platform.page.ts`, 'site-15': `${S}forms/form.page.ts`, 'site-16': '',
};
const SITE = `${S}sections/landing.ts`;
const HR = 'src/app/features/hr/hr-shell.ts';

test.beforeEach(() => test.skip(test.info().project.name !== 'desktop-1280', 'Runs once, in desktop-1280: it tries the rules on lists and opens no page'));

test('AC-1 each of the ten finished checks is woken by its own notes file and by nothing else', () => {
  const problems: string[] = [];
  for (const [card, page] of Object.entries(FINISHED)) {
    const notes = `${A}cards/${card}.md`;
    if (!carriesNotes(card, [notes])) problems.push(`${card} sleeps through its own notes file alone`);
    if (!carriesNotes(card, [SITE, notes, HR])) problems.push(`${card} sleeps through its own notes file among others`);
    const others = [...Object.keys(FINISHED).filter((c) => c !== card), 'site-02', 'site-19', 'site-23'];
    const quiet = [
      ...(page ? [page] : []), SITE, `${A}${card}.spec.ts`, `${A}support/${card}/files.ts`, `${A}support/${card}/page.ts`,
      'src/styles/design-system/site.css', 'src/styles/design-system/platform.css', ...others.map((c) => `${A}cards/${c}.md`),
      // look-alikes
      `${notes}.bak`, `${A}cards/${card}.5.md`, `${A}cards/old/${card}.md`, `${A}cards/old-${card}.md`, `${A}cards/${card}xmd`, `cards/${card}.md`, `pepla-web/${notes}`,
    ];
    for (const f of quiet) if (carriesNotes(card, [f])) problems.push(`${card} is woken by ${f}`);
    if (carriesNotes(card, quiet)) problems.push(`${card} is woken by all of these together`);
    if (carriesNotes(card, [])) problems.push(`${card} is woken by an empty change`);
  }
  expect(problems).toEqual([]);
});

test('AC-2 the three standing guards judge every change to the site, leave out only the acceptance tests and public/site/, and name each file they refuse', () => {
  const problems: string[] = [];
  /** `refused`: the exact files refused by name, or 'not judged'. */
  const want = (g: Guard, what: string, changed: string[], refused: string[] | 'not judged'): void => {
    const v = siteGuard(g, changed);
    const got = v.judged ? JSON.stringify([...v.refused].sort()) : 'not judged';
    const wanted = refused === 'not judged' ? refused : JSON.stringify([...refused].sort());
    if (got !== wanted) problems.push(`${g}, ${what}: wanted ${wanted}, got ${got}`);
    if (!v.judged && (v.refused.length || v.signedIn.length)) problems.push(`${g}, ${what}: refuses files of a change it does not judge`);
  };
  const SPENT = [`${A}nh-396-page.spec.ts`, `${A}cards/nh-396-page.md`];
  for (const g of GUARDS) {
    // What wakes a guard.
    for (const f of [SITE, 'src/app/features/public/public-page.ts', `${A}site-10.spec.ts`, `${A}site-19.spec.ts`, `${A}support/site-10/files.ts`, `${A}cards/site-23.md`]) {
      want(g, `a change to ${f}`, [f], []);
      want(g, `a change to ${f} with an HR page`, [f, HR], [HR]);
    }
    // What does not.
    for (const f of [HR, 'src/app/app.routes.ts', 'public/site/today.jpg', 'src/styles/design-system/site.css', 'angular.json', `${A}nh-359.spec.ts`, `${A}support/nh-501/look.ts`]) {
      want(g, `${f} alone`, [f], 'not judged');
    }
    want(g, 'an empty change', [], 'not judged');
    // NH-396's own pull request is merged: its files switch nothing off any more.
    for (const spent of [[SPENT[0]!], [SPENT[1]!], SPENT]) {
      want(g, `a site change that holds ${spent.join(' and ')}`, [SITE, ...spent], []);
      want(g, `a site change with an HR page that holds ${spent.join(' and ')}`, [SITE, HR, ...spent], [HR]);
    }
    // The wider trigger is site-03's alone.
    for (const f of ['src/app/site.routes.ts', 'src/app/app.routes.server.ts', 'e2e/parity/landing.ts']) {
      want(g, `${f} alone`, [f], g === 'site-03' ? [] : 'not judged');
      want(g, `${f} with an HR page`, [f, HR], g === 'site-03' ? [HR] : 'not judged');
    }
    // NH-388: its moves of four site tests are not a site change, a real site change beside them is, and without its notes file they are.
    const nh388 = [`${A}cards/nh-388.md`, `${A}nh-388.spec.ts`, ...['01', '03', '04', '05'].map((n) => `${A}site-${n}.spec.ts`), 'e2e/support/help.ts', 'src/app/app.config.ts', HR];
    const nh388App = ['e2e/support/help.ts', 'src/app/app.config.ts', HR];
    want(g, "NH-388's own change", nh388, 'not judged');
    want(g, "NH-388's own change with a site file", [...nh388, SITE], nh388App);
    want(g, "NH-388's own change with another site test", [...nh388, `${A}site-02.spec.ts`], nh388App);
    want(g, "NH-388's own change without its notes file", nh388.slice(1), nh388App);
    // NH-501: its change to the site is judged, its tests alone are not a site change.
    want(g, "NH-501's own change", [`${A}cards/nh-501.md`, `${A}nh-501.spec.ts`, `${A}support/nh-501/look.ts`, `${S}site-styles.ts`], []);
    // NH-502: exactly its own app files are left out.
    const nh502App = ['src/index.html', 'src/app/app.ts', 'src/app/core/theme.ts', 'src/app/core/theme.spec.ts', HR, 'src/app/features/admin/admin-shell.ts',
      'src/app/features/recruitment/manager-shell.ts', 'src/app/features/start/employee-shell.ts'];
    const nh502 = [`${A}cards/nh-502.md`, `${A}nh-502.spec.ts`, `${A}nh-485.spec.ts`, `${A}support/nh-502/look.ts`, ...['02', '03', '04', '05'].map((n) => `${A}site-${n}.spec.ts`),
      `${S}site-styles.ts`, ...nh502App];
    want(g, "NH-502's own change", nh502, []);
    want(g, "NH-502's own change with another HR page", [...nh502, 'src/app/features/hr/document.page.ts'], ['src/app/features/hr/document.page.ts']);
    want(g, "NH-502's own change without its notes file", nh502.slice(1), nh502App);
    // Left out of the judging: the acceptance tests and the site's own pictures.
    want(g, 'test files of any card and pictures of the site', [SITE, `${A}nh-359.spec.ts`, `${A}cards/nh-402.md`, `${A}support/rec-ui/kit.ts`, `${A}support/fixtures.ts`, `${A}allow/nh-402.json`,
      'public/site/today.jpg', 'public/site/phone/document.jpg'], []);
    // Today's list, unchanged.
    want(g, "today's list", [SITE, 'src/app/features/public/public-page.ts', 'src/app/app.routes.ts', 'src/app/app.routes.server.ts', 'src/app/site.routes.ts', 'e2e/parity/landing.ts',
      'angular.json', 'src/styles.css', 'README.md', 'src/styles/design-system/site.css', 'src/styles/design-system/sync.json', 'src/app/ds/core/icon.registry.ts',
      'scripts/design-system-sync.mjs', 'scripts/verify-design.mjs', 'scripts/verify-design.test.mjs'], []);
    for (const f of ['public/today.jpg', 'public/site-old/x.jpg', 'public/site', 'public/site.jpg', 'src/public/site/x.jpg', 'e2e/journeys/add-an-employee.e2e.ts', 'e2e/support/help.ts', 'e2e/fixtures/people.ts',
      'e2e/playwright.config.ts', 'e2e/acceptance-old/x.spec.ts', 'src/index.html', 'src/app/app.ts', 'src/app/app.config.ts', 'src/app/core/theme.ts', 'src/app/ds/navigation/shell.ts',
      'src/app/ds/site-old/x.ts', 'src/app/app.routes.ts.bak', 'src/app/ds/core/icon.ts', 'src/environments/environment.ts', 'scripts/verify-public-names.mjs', 'docs/README.md', 'package.json']) {
      want(g, `a site change with ${f}`, [SITE, f], [f]);
    }
    // site-05 alone also refuses a path that climbs.
    want(g, 'a path that climbs', [SITE, `${S}../core/x.ts`], g === 'site-05' ? [`${S}../core/x.ts`] : []);
  }
  expect(problems).toEqual([]);
});

test('AC-3 signed-in code beside a change to the site is refused by all three guards, on a plain list and on the SITE-22 and SITE-23 lists', () => {
  const lists: Record<string, string[]> = { 'a plain list': [SITE], 'SITE-22 step A': PLANNED['SITE-22 step A']!, 'SITE-22 step B': PLANNED['SITE-22 step B']!, 'SITE-23': PLANNED['SITE-23']! };
  // true: also named as signed-in code (ds/all.ts and the pages; core is refused as a file outside the site, as before).
  const bad: Record<string, boolean> = { [HR]: true, 'src/app/features/sign-in/sign-in.page.ts': true, 'src/app/core/auth.ts': false, 'src/app/core/auth/auth.service.ts': false, 'src/app/ds/all.ts': true };
  const problems: string[] = [];
  for (const g of GUARDS) for (const [name, list] of Object.entries(lists)) for (const [f, signedIn] of Object.entries(bad)) {
    const v = siteGuard(g, [...list, f]);
    if (!v.judged) problems.push(`${g} does not judge ${name} with ${f}`);
    else if (!v.refused.includes(f)) problems.push(`${g} lets ${f} through with ${name}`);
    else if (v.signedIn.includes(f) !== signedIn) problems.push(`${g} ${signedIn ? 'does not name' : 'names'} ${f} as signed-in code, with ${name}`);
  }
  expect(problems).toEqual([]);
});

test('AC-4 the sync and every planned site card pass all thirteen older file checks', () => {
  const problems: string[] = [];
  for (const [name, list] of Object.entries(PLANNED)) {
    for (const g of GUARDS) {
      const v = siteGuard(g, list);
      if (v.refused.length || v.signedIn.length) problems.push(`${g} refuses ${name}: ${[...v.refused, ...v.signedIn].join(', ')}`);
      // The sync holds no site file; every other list is a change to the site, and is judged.
      if (v.judged !== (name !== 'the design system sync with a changed site.css')) problems.push(`${g} ${v.judged ? 'judges' : 'does not judge'} ${name}`);
    }
    for (const card of Object.keys(FINISHED)) if (carriesNotes(card, list)) problems.push(`${card} is woken by ${name}`);
  }
  expect(problems).toEqual([]);
});
